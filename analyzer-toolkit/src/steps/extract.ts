import fs from "fs";
import path from "path";
import type { FetchResult, StandardJsonInput, ExtractionResult, ExtractedContract } from "../types.js";

export function parseSourceCode(raw: Record<string, unknown>): StandardJsonInput {
  const sourceCode = raw.SourceCode as string | undefined;

  if (!sourceCode) {
    throw new Error("Contract source is missing from fetch result");
  }

  if (sourceCode.startsWith("{{")) {
    return JSON.parse(sourceCode.slice(1, -1));
  } else if (sourceCode.startsWith("{")) {
    return JSON.parse(sourceCode);
  }

  return buildFlatStandardJsonInput(raw, sourceCode);
}

function buildFlatStandardJsonInput(
  raw: Record<string, unknown>,
  sourceCode: string
): StandardJsonInput {
  const contractName = (raw.ContractName as string) || "Contract";
  const fileName = contractName.replace(/[^a-zA-Z0-9_.-]/g, "_") + ".sol";
  const optimizerEnabled = (raw.OptimizationUsed as string) === "1";
  const runsRaw = raw.Runs as string | undefined;
  const runs = runsRaw ? Number(runsRaw) : NaN;
  const evmVersion = (raw.EVMVersion as string) || undefined;

  const settings: StandardJsonInput["settings"] = {};

  if (optimizerEnabled) {
    settings.optimizer = {
      enabled: true,
      runs: Number.isFinite(runs) ? runs : 200,
    };
  }

  if (evmVersion) {
    settings.evmVersion = evmVersion;
  }

  return {
    language: "Solidity",
    sources: {
      [fileName]: { content: sourceCode },
    },
    settings,
  };
}

function commonPrefix(paths: string[]): string {
  if (paths.length === 0) return "";

  const parts = paths.map((p) => p.split(path.sep));
  const common: string[] = [];

  for (let i = 0; i < parts[0].length; i++) {
    const segment = parts[0][i];
    if (parts.every((p) => p[i] === segment)) {
      common.push(segment);
    } else {
      break;
    }
  }

  return common.length > 0 ? common.join(path.sep) + path.sep : "";
}

function extractSolSources(data: StandardJsonInput, outputDir: string): string {
  const absolutePaths = Object.keys(data.sources).filter((p) =>
    path.isAbsolute(p)
  );
  const prefix = commonPrefix(absolutePaths);

  const newSources: Record<string, { content: string }> = {};

  for (const [srcPath, source] of Object.entries(data.sources)) {
    const relativeRaw = srcPath.startsWith(prefix)
      ? srcPath.slice(prefix.length)
      : srcPath;
    const normalizedRelative = path.normalize(relativeRaw).replace(/^([/\\])+/g, "");
    const fullPath = path.resolve(outputDir, normalizedRelative);
    if (!fullPath.startsWith(path.resolve(outputDir) + path.sep)) {
      throw new Error(`Unsafe source path detected: ${srcPath}`);
    }
    fs.mkdirSync(path.dirname(fullPath), { recursive: true });
    fs.writeFileSync(fullPath, source.content);

    newSources[normalizedRelative] = source;
  }

  // Fix settings for slither compatibility
  if (data.settings) {
    data.settings.outputSelection = {
      "*": {
        "*": [
          "abi",
          "evm.bytecode",
          "evm.deployedBytecode",
          "devdoc",
          "userdoc",
          "metadata",
        ],
        "": ["ast"],
      },
    };

    if (data.settings.libraries) {
      const newLibraries: Record<string, Record<string, string>> = {};
      for (const [libPath, addrs] of Object.entries(data.settings.libraries)) {
        const relativeLib = libPath.startsWith(prefix)
          ? libPath.slice(prefix.length)
          : libPath;
        newLibraries[relativeLib] = addrs;
      }
      data.settings.libraries = newLibraries;
    }
  }

  data.sources = newSources;

  const outputJsonPath = path.join(outputDir, "input.json");
  fs.writeFileSync(outputJsonPath, JSON.stringify(data, null, 2));

  return outputJsonPath;
}

function extractOne(
  raw: Record<string, unknown>,
  address: string,
  outputDir: string
): ExtractedContract {
  const sourceJson = parseSourceCode(raw);
  const contractName = (raw.ContractName as string) || "Unknown";
  const inputJsonPath = extractSolSources(sourceJson, outputDir);

  return {
    role: "primary",
    contractName,
    address,
    inputJsonPath,
    outputDir,
  };
}

/**
 * Extract contract source files from a FetchResult into the given outputDir.
 * Returns an ExtractionResult describing what was extracted.
 */
export function extractContract(fetchResult: FetchResult, outputDir: string): ExtractionResult {
  fs.mkdirSync(outputDir, { recursive: true });

  const primary = extractOne(
    fetchResult.primary.raw,
    fetchResult.primary.address,
    outputDir
  );
  primary.role = "primary";

  const result: ExtractionResult = {
    primary,
    isProxy: fetchResult.implementation !== null,
  };

  if (fetchResult.implementation) {
    const implDir = path.join(outputDir, "implementation");
    const impl = extractOne(
      fetchResult.implementation.raw,
      fetchResult.implementation.address,
      implDir
    );
    impl.role = "implementation";
    result.implementation = impl;
  }

  return result;
}

// ── CLI entrypoint ─────────────────────────────────────────────────

function main() {
  const dirArg = process.argv[2];

  if (!dirArg) {
    console.error("Usage: pnpm extract <chainId>-<address>");
    process.exit(1);
  }

  const baseDir = path.resolve(`.extracted/${dirArg}`);
  const fetchResultPath = path.join(baseDir, "fetch-result.json");

  if (!fs.existsSync(fetchResultPath)) {
    console.error(`Error: ${fetchResultPath} not found — run "pnpm fetch" first`);
    process.exit(1);
  }

  const fetchResult: FetchResult = JSON.parse(
    fs.readFileSync(fetchResultPath, "utf-8")
  );

  console.log(`Extracting contracts from ${dirArg}:`);

  const extraction = extractContract(fetchResult, baseDir);

  console.log(`  Primary: ${extraction.primary.contractName} (${extraction.primary.address})`);
  console.log(`    → ${extraction.primary.outputDir}`);

  if (extraction.implementation) {
    console.log(`  Implementation: ${extraction.implementation.contractName} (${extraction.implementation.address})`);
    console.log(`    → ${extraction.implementation.outputDir}`);
  }

  console.log("\nDone.");
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main();
}
