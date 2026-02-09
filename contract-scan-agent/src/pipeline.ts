import fs from "fs";
import os from "os";
import path from "path";
import {
  fetchContract,
  extractContract,
  analyzeContracts,
  ensureSolcVersion,
} from "analyzer-toolkit";
import type { CombinedAnalysisResult, FetchResult } from "analyzer-toolkit";
import { createPublicClient, http } from "viem";
import { base, mainnet } from "viem/chains";
import { AnalysisError, AnalysisErrorCode } from "./errors.js";
import {
  getCachedAnalysis,
  cacheAnalysis,
  getCachedFetch,
  cacheFetch,
  getTask,
  updateTaskStatus,
} from "./db.js";

// ── Semaphore ──────────────────────────────────────────────────────

export class Semaphore {
  private current = 0;
  private queue: Array<() => void> = [];

  constructor(private readonly max: number) {}

  get waiting(): number {
    return this.queue.length;
  }

  get running(): number {
    return this.current;
  }

  acquire(): Promise<void> {
    if (this.current < this.max) {
      this.current++;
      return Promise.resolve();
    }
    return new Promise<void>((resolve) => {
      this.queue.push(resolve);
    });
  }

  release(): void {
    const next = this.queue.shift();
    if (next) {
      next();
    } else {
      this.current--;
    }
  }
}

const MAX_CONCURRENT = parseInt(process.env.MAX_CONCURRENT_ANALYSES || "2", 10);
export const analysisSemaphore = new Semaphore(MAX_CONCURRENT);

// ── Progress callback ──────────────────────────────────────────────

export type ProgressCallback = (stage: string, detail?: string) => void;

// ── Pipeline ───────────────────────────────────────────────────────

export async function runAnalysisPipeline(
  jobId: string,
  chainId: string,
  address: string,
  onProgress?: ProgressCallback
): Promise<CombinedAnalysisResult> {
  const normalizedAddress = address.toLowerCase();

  ensureNotCanceled(jobId);

  // Check analysis cache first
  const cached = getCachedAnalysis(chainId, normalizedAddress);
  if (cached && !cached.is_proxy) {
    onProgress?.("cache_hit", "Returning cached analysis result");
    updateTaskStatus(jobId, "completed", { resultJson: cached.result_json });
    return JSON.parse(cached.result_json) as CombinedAnalysisResult;
  }

  let tmpDir: string | null = null;
  let acquired = false;

  // Acquire semaphore (may wait if at capacity)
  const queuePos = analysisSemaphore.waiting;
  if (queuePos > 0) {
    onProgress?.("queued", `Position ${queuePos} in queue`);
  }
  await analysisSemaphore.acquire();
  acquired = true;
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), `scan-${jobId}-`));

  try {
    ensureNotCanceled(jobId);

    // Step 0: Check contract code exists
    onProgress?.("checking_code", "Checking contract code on chain");
    await ensureContractCode(chainId, normalizedAddress);

    // Step 1: Fetch from Etherscan (check cache first)
    onProgress?.("fetching", `Fetching contract source from Etherscan`);
    let fetchResult: FetchResult;

    const cachedFetch = getCachedFetch(chainId, normalizedAddress);
    if (cachedFetch) {
      // Reconstruct FetchResult from cache
      const rawData = JSON.parse(cachedFetch.raw_json);
      fetchResult = rawData as FetchResult;
    } else {
      const apiKey = process.env.ETHERSCAN_API_KEY;
      if (!apiKey) {
        throw new AnalysisError(
          AnalysisErrorCode.INTERNAL_ERROR,
          "ETHERSCAN_API_KEY not configured"
        );
      }

      try {
        fetchResult = await fetchContract(normalizedAddress, chainId, apiKey);
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : String(err);
        if (msg.includes("not verified")) {
          throw new AnalysisError(AnalysisErrorCode.CONTRACT_NOT_VERIFIED, msg);
        }
        if (msg.includes("rate limit") || msg.includes("Rate limit")) {
          throw new AnalysisError(AnalysisErrorCode.ETHERSCAN_RATE_LIMIT, msg, true);
        }
        throw new AnalysisError(AnalysisErrorCode.ETHERSCAN_API_ERROR, msg, true);
      }

      // Cache the raw fetch result
      cacheFetch(
        chainId,
        normalizedAddress,
        JSON.stringify(fetchResult),
        true,
        fetchResult.implementation !== null,
        fetchResult.implementation?.address ?? null,
        fetchResult.primary.compilerVersion
      );
    }

    if (cached && cached.is_proxy) {
      const cachedImpl = cached.impl_address?.toLowerCase() ?? null;
      const latestImpl = fetchResult.implementation?.address?.toLowerCase() ?? null;
      if (cachedImpl && latestImpl && cachedImpl === latestImpl) {
        onProgress?.("cache_hit", "Returning cached analysis result");
        updateTaskStatus(jobId, "completed", { resultJson: cached.result_json });
        return JSON.parse(cached.result_json) as CombinedAnalysisResult;
      }
    }

    ensureNotCanceled(jobId);

    // Step 2: Extract .sol files
    onProgress?.("extracting", "Extracting Solidity source files");
    let extraction;
    try {
      extraction = extractContract(fetchResult, tmpDir);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes("Standard JSON Input")) {
        throw new AnalysisError(AnalysisErrorCode.FORMAT_NOT_SUPPORTED, msg);
      }
      throw new AnalysisError(AnalysisErrorCode.EXTRACTION_FAILED, msg);
    }

    ensureNotCanceled(jobId);

    // Step 3: Parse compiler version and ensure solc is available
    onProgress?.("solc", "Preparing Solidity compiler");

    const compilerVersion = fetchResult.primary.compilerVersion;
    if (!compilerVersion) {
      throw new AnalysisError(
        AnalysisErrorCode.SOLC_VERSION_UNKNOWN,
        `Could not parse compiler version from Etherscan response for ${normalizedAddress}`
      );
    }

    let solcPath: string;
    try {
      solcPath = await ensureSolcVersion(compilerVersion);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      throw new AnalysisError(AnalysisErrorCode.SOLC_INSTALL_FAILED, msg);
    }

    ensureNotCanceled(jobId);

    // Step 4: Run slither analysis
    const timeout = parseInt(process.env.SCAN_TIMEOUT_MS || "120000", 10);
    onProgress?.("analyzing", "Running Slither static analysis");
    const result = await analyzeContracts(extraction, { solcPath, timeout });

    if (fetchResult.primary.raw.Proxy === "1" && !fetchResult.implementation) {
      result.warnings = [
        "Proxy detected but implementation source is unavailable or unverified on Etherscan.",
      ];
    }

    // Step 5: Cache result
    cacheAnalysis(
      chainId,
      normalizedAddress,
      result.isProxy,
      fetchResult.implementation?.address ?? null,
      compilerVersion ?? null,
      result.overall_risk,
      result.adjusted_risk,
      JSON.stringify(result)
    );

    updateTaskStatus(jobId, "completed", { resultJson: JSON.stringify(result) });
    onProgress?.("completed", "Analysis complete");

    return result;
  } catch (err) {
    // Map known errors
    if (err instanceof AnalysisError) {
      updateTaskStatus(jobId, err.code === AnalysisErrorCode.TASK_CANCELED ? "canceled" : "failed", {
        errorCode: err.code,
        errorMessage: err.message,
      });
      throw err;
    }

    // Unexpected error
    const msg = err instanceof Error ? err.message : String(err);
    updateTaskStatus(jobId, "failed", {
      errorCode: AnalysisErrorCode.INTERNAL_ERROR,
      errorMessage: msg,
    });
    throw new AnalysisError(AnalysisErrorCode.INTERNAL_ERROR, msg);
  } finally {
    // Always clean up temp dir and release semaphore
    if (acquired) {
      analysisSemaphore.release();
    }
    if (tmpDir) {
      try {
        fs.rmSync(tmpDir, { recursive: true, force: true });
      } catch {
        // ignore cleanup errors
      }
    }
  }
}

async function ensureContractCode(chainId: string, address: string) {
  const chain = getChain(chainId);
  const client = createPublicClient({ chain, transport: http() });
  let code: string | undefined;

  try {
    code = await client.getCode({ address: address as `0x${string}` });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new AnalysisError(AnalysisErrorCode.INTERNAL_ERROR, msg, true);
  }

  if (!code || code === "0x") {
    throw new AnalysisError(
      AnalysisErrorCode.CONTRACT_NO_CODE,
      `No contract code deployed at ${address} on chain ${chainId}`
    );
  }
}

function getChain(chainId: string) {
  switch (chainId) {
    case "1":
      return mainnet;
    case "8453":
      return base;
    default:
      throw new AnalysisError(
        AnalysisErrorCode.UNSUPPORTED_CHAIN,
        `Chain ${chainId} is not supported`
      );
  }
}

function ensureNotCanceled(jobId: string) {
  const task = getTask(jobId);
  if (task && task.status === "canceled") {
    throw new AnalysisError(AnalysisErrorCode.TASK_CANCELED, "Task was canceled");
  }
}
