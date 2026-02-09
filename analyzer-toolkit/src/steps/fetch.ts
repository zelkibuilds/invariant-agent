import fs from "fs";
import path from "path";
import type { FetchResult } from "../types.js";

const ZERO_ADDRESS = "0x0000000000000000000000000000000000000000";

export async function fetchFromEtherscan(
  contractAddress: string,
  chainId: string,
  apiKey: string
): Promise<Record<string, unknown>> {
  const url = new URL("https://api.etherscan.io/v2/api");
  url.searchParams.append("chainid", chainId);
  url.searchParams.append("module", "contract");
  url.searchParams.append("action", "getsourcecode");
  url.searchParams.append("address", contractAddress);
  url.searchParams.append("apikey", apiKey);

  const data = await fetchJsonWithRetry(url.toString(), 15_000, 5);
  const response = data as {
    status?: string;
    message?: string;
    result?: unknown;
  };
  const resultArray = Array.isArray(response.result) ? response.result : null;

  if (response.status !== "1" || !resultArray || resultArray.length === 0) {
    throw new Error(
      `Etherscan API error: ${response.message || "Failed to fetch contract source"}`
    );
  }

  return resultArray[0] as Record<string, unknown>;
}

async function fetchJsonWithRetry(
  url: string,
  timeoutMs: number,
  retries: number
): Promise<unknown> {
  let lastError: Error | null = null;
  const baseDelayMs = 500;
  const maxDelayMs = 4_000;

  for (let attempt = 0; attempt <= retries; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetch(url, { signal: controller.signal });
      const text = await response.text();
      if (!response.ok) {
        throw new Error(`Etherscan API error: HTTP ${response.status} ${response.statusText}`);
      }
      try {
        return JSON.parse(text) as Record<string, unknown>;
      } catch {
        throw new Error("Etherscan API error: invalid JSON response");
      }
    } catch (err: unknown) {
      lastError = err instanceof Error ? err : new Error(String(err));
      if (attempt === retries) break;
      const expDelay = Math.min(maxDelayMs, baseDelayMs * 2 ** attempt);
      const jitter = Math.floor(Math.random() * 200);
      await new Promise((resolve) => setTimeout(resolve, expDelay + jitter));
    } finally {
      clearTimeout(timer);
    }
  }

  throw lastError ?? new Error("Etherscan API error: request failed");
}

export function isVerified(raw: Record<string, unknown>): boolean {
  const sourceCode = raw.SourceCode as string | undefined;
  const abi = raw.ABI as string | undefined;
  if (!sourceCode || sourceCode === "") return false;
  if (abi === "Contract source code not verified") return false;
  return true;
}

function extractCompilerVersion(raw: Record<string, unknown>): string | null {
  const cv = raw.CompilerVersion as string | undefined;
  if (!cv) return null;
  const match = cv.match(/v?(\d+\.\d+\.\d+)/);
  return match ? match[1] : null;
}

/**
 * Fetch a contract (and its implementation if proxy) from Etherscan.
 * Returns a FetchResult with raw API responses and compiler versions.
 */
export async function fetchContract(
  address: string,
  chainId: string,
  apiKey: string
): Promise<FetchResult> {
  const primaryRaw = await fetchFromEtherscan(address, chainId, apiKey);

  if (!isVerified(primaryRaw)) {
    throw new Error(
      `Contract ${address} on chain ${chainId} is not verified on Etherscan.`
    );
  }

  const result: FetchResult = {
    primary: {
      address,
      raw: primaryRaw,
      compilerVersion: extractCompilerVersion(primaryRaw),
    },
    implementation: null,
  };

  // Detect proxy and fetch implementation
  if (primaryRaw.Proxy === "1") {
    const implAddress = primaryRaw.Implementation as string | undefined;
    if (implAddress && implAddress !== ZERO_ADDRESS) {
      try {
        const implRaw = await fetchFromEtherscan(implAddress, chainId, apiKey);
        if (isVerified(implRaw)) {
          result.implementation = {
            address: implAddress,
            raw: implRaw,
            compilerVersion: extractCompilerVersion(implRaw),
          };
        } else {
          console.warn(
            `Warning: implementation ${implAddress} is not verified — skipping implementation source`
          );
        }
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : String(err);
        console.warn(
          `Warning: proxy detected but failed to fetch implementation at ${implAddress}: ${msg}`
        );
      }
    }
  }

  return result;
}

// ── CLI entrypoint ─────────────────────────────────────────────────

async function main() {
  const contractAddress = process.argv[2];
  const chainId = process.argv[3];

  if (!contractAddress || !chainId) {
    console.error("Usage: pnpm fetch <address> <chainId>");
    process.exit(1);
  }

  const apiKey = process.env.ETHERSCAN_API_KEY;
  if (!apiKey) {
    console.error("Error: ETHERSCAN_API_KEY environment variable is required");
    process.exit(1);
  }

  let result: FetchResult;
  try {
    result = await fetchContract(contractAddress, chainId, apiKey);
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error(`Error: ${msg}`);
    process.exit(1);
  }

  const outputDir = path.resolve(`.extracted/${chainId}-${contractAddress}`);
  fs.mkdirSync(outputDir, { recursive: true });
  const outputPath = path.join(outputDir, "fetch-result.json");
  fs.writeFileSync(outputPath, JSON.stringify(result, null, 2) + "\n");

  console.log(`Fetched:   ${contractAddress} (chain ${chainId})`);
  console.log(`Proxy:     ${result.implementation ? "yes" : "no"}`);
  if (result.implementation) {
    console.log(`Impl:      ${result.implementation.address}`);
  }
  console.log(`Compiler:  ${result.primary.compilerVersion || "unknown"}`);
  console.log(`Saved:     ${outputPath}`);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main();
}
