import fs from "fs";
import path from "path";
import { execFile } from "child_process";
import type { ExtractedContract, ExtractionResult } from "../types.js";

// ── Types ──────────────────────────────────────────────────────────

export interface FindingLocation {
  type: string;
  name: string;
  file: string;
  lines: number[];
  contract: string | null;
  function: string | null;
}

export interface CriticalFinding {
  check: string;
  impact: string;
  confidence: string;
  description: string;
  locations: FindingLocation[];
  possible_false_positive?: boolean;
  fp_reason?: string;
}

export interface LowFinding {
  check: string;
  impact: string;
  confidence: string;
  description: string;
  possible_false_positive?: boolean;
  fp_reason?: string;
}

export interface FindingSummary {
  total: number;
  high: number;
  medium: number;
  low: number;
  informational: number;
}

export interface ContractAnalysisSuccess {
  success: true;
  contract: string;
  contractName: string;
  address: string;
  summary: FindingSummary;
  adjusted_summary: FindingSummary;
  critical_findings: CriticalFinding[];
  low_findings: LowFinding[];
  informational_count: number;
}

export interface ContractAnalysisError {
  success: false;
  contract: string | null;
  contractName: string;
  address: string;
  error: string;
}

export type ContractAnalysisResult = ContractAnalysisSuccess | ContractAnalysisError;

export type OverallRisk = "error" | "critical" | "review" | "low";

export interface CombinedAnalysisResult {
  timestamp: string;
  isProxy: boolean;
  proxy: ContractAnalysisResult;
  implementation?: ContractAnalysisResult;
  overall_risk: OverallRisk;
  adjusted_risk: OverallRisk;
  fp_disclaimer: string;
  warnings?: string[];
}

export interface AnalyzeOptions {
  solcPath?: string;
  timeout?: number;
}

// ── Slither raw JSON types (subset) ────────────────────────────────

interface SlitherElement {
  type: string;
  name: string;
  source_mapping: {
    filename_relative: string;
    lines: number[];
  };
  type_specific_fields?: {
    parent?: {
      name?: string;
      signature?: string;
      type_specific_fields?: {
        parent?: {
          name?: string;
        };
      };
    };
  };
}

interface SlitherDetector {
  check: string;
  impact: string;
  confidence: string;
  description: string;
  elements: SlitherElement[];
}

interface SlitherRawOutput {
  success: boolean;
  results: {
    detectors: SlitherDetector[];
  };
}

// ── False-positive detection rules ────────────────────────────────

interface FPRule {
  check: string;
  match: (d: SlitherDetector) => boolean;
  reason: string;
}

const PROXY_PATH_RE = /proxy|upgradeability|upgradeable/i;

function hasProxyPath(d: SlitherDetector): boolean {
  return d.elements.some((el) => PROXY_PATH_RE.test(el.source_mapping.filename_relative));
}

const FP_RULES: FPRule[] = [
  {
    check: "incorrect-return",
    match: hasProxyPath,
    reason: "Assembly `return` in transparent proxy ifAdmin() modifier is intentional delegation, not a bug",
  },
  {
    check: "controlled-delegatecall",
    match: hasProxyPath,
    reason: "Delegatecall target is admin-controlled storage slot in proxy pattern",
  },
  {
    check: "locked-ether",
    match: hasProxyPath,
    reason: "Proxy receives ETH via fallback but delegates to implementation for withdrawal",
  },
  {
    check: "incorrect-modifier",
    match: (d) => /ifAdmin/.test(d.description),
    reason: "Transparent proxy ifAdmin() intentionally skips `_;` for non-admin callers",
  },
  {
    check: "timestamp",
    match: (d) => /permit|deadline|expired|authorization|validAfter|validBefore/i.test(d.description),
    reason: "Deadline/expiry checks — miner manipulation of ~15s is negligible",
  },
  {
    check: "shadowing-local",
    match: (d) => /Ownable\.owner\(\)/.test(d.description),
    reason: "Parameter `owner` shadowing Ownable.owner() getter is a naming convention issue",
  },
];

function annotateFinding<T extends { check: string; description?: string }>(
  finding: T,
  detector: SlitherDetector
): T {
  for (const rule of FP_RULES) {
    if (finding.check === rule.check && rule.match(detector)) {
      return { ...finding, possible_false_positive: true, fp_reason: rule.reason };
    }
  }
  return finding;
}

const FP_DISCLAIMER =
  "Findings marked possible_false_positive are based on known slither detection patterns " +
  "that commonly produce false positives (e.g., transparent proxy patterns, permit deadline checks). " +
  "These annotations are heuristic — manual review is recommended to confirm or dismiss each flagged finding.";

// ── Internal helpers ───────────────────────────────────────────────

function findEntrySol(outputDir: string, contractName: string): string | null {
  const inputJsonPath = path.join(outputDir, "input.json");
  if (fs.existsSync(inputJsonPath)) {
    const inputJson = JSON.parse(fs.readFileSync(inputJsonPath, "utf-8"));
    const sources = Object.keys(inputJson.sources || {});
    for (const srcKey of sources) {
      if (srcKey.startsWith("@")) continue;
      const basename = path.basename(srcKey, ".sol");
      if (basename === contractName) {
        return srcKey;
      }
    }
  }

  const solFiles = findSolFiles(outputDir);
  const pattern = new RegExp(`\\bcontract\\s+${contractName}\\b`);
  for (const solFile of solFiles) {
    const relPath = path.relative(outputDir, solFile);
    if (relPath.startsWith("@") || relPath.includes("node_modules")) continue;
    const content = fs.readFileSync(solFile, "utf-8");
    if (pattern.test(content)) {
      return relPath;
    }
  }

  return null;
}

function findSolFiles(dir: string): string[] {
  const results: string[] = [];
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...findSolFiles(fullPath));
    } else if (entry.name.endsWith(".sol")) {
      results.push(fullPath);
    }
  }
  return results;
}

function runSlither(
  outputDir: string,
  entrySol: string,
  options?: AnalyzeOptions
): Promise<{ success: boolean; raw: SlitherRawOutput | null; error?: string }> {
  return new Promise((resolve) => {
    const args = [entrySol, "--json", "-", "--exclude-dependencies", "--solc-disable-warnings"];
    if (options?.solcPath) {
      args.push("--solc", options.solcPath);
    }

    execFile(
      "slither",
      args,
      {
        cwd: outputDir,
        maxBuffer: 50 * 1024 * 1024,
        timeout: options?.timeout ?? 120_000,
      },
      (error, stdout, _stderr) => {
        if (error && (error as NodeJS.ErrnoException).code === "ENOENT") {
          resolve({
            success: false,
            raw: null,
            error: "slither not found — install via: pip install slither-analyzer",
          });
          return;
        }

        if (!stdout || stdout.trim().length === 0) {
          resolve({
            success: false,
            raw: null,
            error: error?.message ?? "slither produced no output",
          });
          return;
        }

        try {
          const raw: SlitherRawOutput = JSON.parse(stdout);
          resolve({ success: true, raw });
        } catch {
          resolve({
            success: false,
            raw: null,
            error: `Failed to parse slither JSON output: ${stdout.slice(0, 200)}`,
          });
        }
      }
    );
  });
}

function transformSlitherOutput(
  raw: SlitherRawOutput,
  entrySol: string,
  contractName: string,
  address: string
): ContractAnalysisSuccess {
  const detectors = raw.results.detectors || [];

  const high = detectors.filter((d) => d.impact === "High");
  const medium = detectors.filter((d) => d.impact === "Medium");
  const low = detectors.filter((d) => d.impact === "Low");
  const informational = detectors.filter((d) => d.impact === "Informational");

  const summary: FindingSummary = {
    total: detectors.length,
    high: high.length,
    medium: medium.length,
    low: low.length,
    informational: informational.length,
  };

  const criticalDetectors = [...high, ...medium];
  const critical_findings: CriticalFinding[] = criticalDetectors.map((d) =>
    annotateFinding(
      {
        check: d.check,
        impact: d.impact,
        confidence: d.confidence,
        description: d.description,
        locations: d.elements.map((el) => ({
          type: el.type,
          name: el.name,
          file: el.source_mapping.filename_relative,
          lines: el.source_mapping.lines.slice(0, 3),
          contract:
            el.type_specific_fields?.parent?.type_specific_fields?.parent?.name ??
            el.type_specific_fields?.parent?.name ??
            null,
          function: el.type_specific_fields?.parent?.signature ?? null,
        })),
      },
      d
    )
  );

  const low_findings: LowFinding[] = low.map((d) =>
    annotateFinding(
      {
        check: d.check,
        impact: d.impact,
        confidence: d.confidence,
        description: d.description,
      },
      d
    )
  );

  const fpHighCount = critical_findings.filter(
    (f) => f.impact === "High" && f.possible_false_positive
  ).length;
  const fpMediumCount = critical_findings.filter(
    (f) => f.impact === "Medium" && f.possible_false_positive
  ).length;
  const fpLowCount = low_findings.filter((f) => f.possible_false_positive).length;

  const adjusted_summary: FindingSummary = {
    total: summary.total - fpHighCount - fpMediumCount - fpLowCount,
    high: summary.high - fpHighCount,
    medium: summary.medium - fpMediumCount,
    low: summary.low - fpLowCount,
    informational: summary.informational,
  };

  return {
    success: true,
    contract: entrySol,
    contractName,
    address,
    summary,
    adjusted_summary,
    critical_findings,
    low_findings,
    informational_count: informational.length,
  };
}

function computeOverallRisk(
  proxy: ContractAnalysisResult,
  impl?: ContractAnalysisResult,
  useAdjusted = false
): OverallRisk {
  const results = [proxy, ...(impl ? [impl] : [])];

  if (results.some((r) => !r.success)) return "error";

  for (const r of results) {
    if (!r.success) continue;
    const s = useAdjusted ? r.adjusted_summary : r.summary;
    if (s.high > 0) return "critical";
  }
  for (const r of results) {
    if (!r.success) continue;
    const s = useAdjusted ? r.adjusted_summary : r.summary;
    if (s.medium > 0) return "review";
  }

  return "low";
}

// ── Core analysis ──────────────────────────────────────────────────

async function analyzeOneContract(
  contract: ExtractedContract,
  options?: AnalyzeOptions
): Promise<ContractAnalysisResult> {
  const { outputDir, contractName, address } = contract;

  const entrySol = findEntrySol(outputDir, contractName);
  if (!entrySol) {
    return {
      success: false,
      contract: null,
      contractName,
      address,
      error: `Could not find entry .sol file for contract "${contractName}" in ${outputDir}`,
    };
  }

  console.error(`  Running slither on ${entrySol} in ${outputDir}...`);
  const result = await runSlither(outputDir, entrySol, options);

  if (!result.success || !result.raw) {
    return {
      success: false,
      contract: entrySol,
      contractName,
      address,
      error: result.error ?? "Unknown slither error",
    };
  }

  return transformSlitherOutput(result.raw, entrySol, contractName, address);
}

/**
 * Analyze all contracts in an ExtractionResult using slither.
 * Accepts optional solcPath and timeout via options.
 */
export async function analyzeContracts(
  extraction: ExtractionResult,
  options?: AnalyzeOptions
): Promise<CombinedAnalysisResult> {
  console.error(`Analyzing proxy contract: ${extraction.primary.contractName}`);
  const proxyResult = await analyzeOneContract(extraction.primary, options);

  let implResult: ContractAnalysisResult | undefined;
  if (extraction.implementation) {
    console.error(
      `Analyzing implementation contract: ${extraction.implementation.contractName}`
    );
    implResult = await analyzeOneContract(extraction.implementation, options);
  }

  return {
    timestamp: new Date().toISOString(),
    isProxy: extraction.isProxy,
    proxy: proxyResult,
    ...(implResult !== undefined ? { implementation: implResult } : {}),
    overall_risk: computeOverallRisk(proxyResult, implResult),
    adjusted_risk: computeOverallRisk(proxyResult, implResult, true),
    fp_disclaimer: FP_DISCLAIMER,
  };
}

// ── CLI entrypoint ─────────────────────────────────────────────────

function detectContractName(dir: string): string {
  const inputJsonPath = path.join(dir, "input.json");
  if (!fs.existsSync(inputJsonPath)) return "Unknown";
  const inputJson = JSON.parse(fs.readFileSync(inputJsonPath, "utf-8"));
  const sources = Object.keys(inputJson.sources || {});
  for (const srcKey of sources) {
    if (srcKey.startsWith("@")) continue;
    return path.basename(srcKey, ".sol");
  }
  return "Unknown";
}

async function main() {
  const args = process.argv.slice(2);
  const jsonFlag = args.includes("--json");
  const positional = args.filter((a) => a !== "--json");
  const dirArg = positional[0];

  if (!dirArg) {
    console.error(
      "Usage: pnpm analyze [--json] <chainId-address>\n" +
        "Example: pnpm analyze --json 8453-0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913"
    );
    process.exit(1);
  }

  const baseDir = path.resolve(`.extracted/${dirArg}`);

  if (!fs.existsSync(baseDir)) {
    console.error(`Error: directory "${baseDir}" not found — run "pnpm fetch" and "pnpm extract" first`);
    process.exit(1);
  }

  const dirName = path.basename(baseDir);
  const dashIdx = dirName.indexOf("-");
  const address = dashIdx >= 0 ? dirName.slice(dashIdx + 1) : dirName;

  const primaryContractName = detectContractName(baseDir);
  const hasImpl = fs.existsSync(path.join(baseDir, "implementation"));

  const extraction: ExtractionResult = {
    primary: {
      role: "primary",
      contractName: primaryContractName,
      address,
      inputJsonPath: path.join(baseDir, "input.json"),
      outputDir: baseDir,
    },
    isProxy: hasImpl,
  };

  if (hasImpl) {
    const implDir = path.join(baseDir, "implementation");
    const implContractName = detectContractName(implDir);
    extraction.implementation = {
      role: "implementation",
      contractName: implContractName,
      address,
      inputJsonPath: path.join(implDir, "input.json"),
      outputDir: implDir,
    };
  }

  const result = await analyzeContracts(extraction);
  const json = JSON.stringify(result, null, 2);

  if (jsonFlag) {
    const outFile = path.join(baseDir, "slither-report.json");
    fs.writeFileSync(outFile, json + "\n");
    console.error(`Wrote ${outFile}`);
  }

  console.log(json);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main();
}
