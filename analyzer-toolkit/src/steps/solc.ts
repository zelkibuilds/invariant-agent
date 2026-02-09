import { execFile } from "child_process";
import fs from "fs";
import path from "path";
import os from "os";

/**
 * Parse Etherscan's CompilerVersion string into a semver version.
 * Examples:
 *   "v0.6.12+commit.27d51765"  → "0.6.12"
 *   "v0.8.28+commit.7893614a"  → "0.8.28"
 *   "0.8.20"                   → "0.8.20"
 */
export function parseCompilerVersion(raw: string): string | null {
  const match = raw.match(/v?(\d+\.\d+\.\d+)/);
  return match ? match[1] : null;
}

/**
 * Return the expected solc binary path for a given version.
 * Uses solc-select's artifact layout.
 */
export function solcBinaryPath(version: string): string {
  return path.join(os.homedir(), ".solc-select", "artifacts", `solc-${version}`, `solc-${version}`);
}

/**
 * Ensure a specific solc version is installed via solc-select.
 * Returns the absolute path to the solc binary.
 *
 * Concurrent-safe: checks file existence (fast path),
 * solc-select install is idempotent, never uses `solc-select use`.
 */
export async function ensureSolcVersion(version: string): Promise<string> {
  const binPath = solcBinaryPath(version);

  // Fast path: already installed
  if (fs.existsSync(binPath)) {
    return binPath;
  }

  // Install via solc-select (idempotent)
  await new Promise<void>((resolve, reject) => {
    execFile("solc-select", ["install", version], { timeout: 60_000 }, (error, _stdout, stderr) => {
      if (error) {
        reject(new Error(`solc-select install ${version} failed: ${stderr || error.message}`));
      } else {
        resolve();
      }
    });
  });

  if (!fs.existsSync(binPath)) {
    throw new Error(`solc-select installed ${version} but binary not found at ${binPath}`);
  }

  return binPath;
}
