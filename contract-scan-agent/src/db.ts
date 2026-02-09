import Database from "better-sqlite3";
import path from "path";
import fs from "fs";

let db: Database.Database;

export function initDatabase(dbPath?: string): Database.Database {
  const resolvedPath = dbPath || process.env.DATABASE_PATH || "./data/contract-scan.db";
  fs.mkdirSync(path.dirname(resolvedPath), { recursive: true });

  db = new Database(resolvedPath);
  db.pragma("journal_mode = WAL");
  db.pragma("foreign_keys = ON");

  db.exec(`
    CREATE TABLE IF NOT EXISTS tasks (
      id TEXT PRIMARY KEY,
      context_id TEXT NOT NULL,
      chain_id TEXT NOT NULL,
      address TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'submitted',
      error_code TEXT,
      error_message TEXT,
      result_json TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS analysis_cache (
      chain_id TEXT NOT NULL,
      address TEXT NOT NULL,
      is_proxy INTEGER NOT NULL DEFAULT 0,
      impl_address TEXT,
      compiler_version TEXT,
      overall_risk TEXT,
      adjusted_risk TEXT,
      result_json TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      PRIMARY KEY (chain_id, address)
    );

    CREATE TABLE IF NOT EXISTS etherscan_cache (
      chain_id TEXT NOT NULL,
      address TEXT NOT NULL,
      raw_json TEXT NOT NULL,
      is_verified INTEGER NOT NULL DEFAULT 1,
      is_proxy INTEGER NOT NULL DEFAULT 0,
      impl_address TEXT,
      compiler_version TEXT,
      fetched_at TEXT NOT NULL DEFAULT (datetime('now')),
      PRIMARY KEY (chain_id, address)
    );
  `);

  return db;
}

export function getDb(): Database.Database {
  if (!db) throw new Error("Database not initialized — call initDatabase() first");
  return db;
}

// ── Tasks ──────────────────────────────────────────────────────────

export interface TaskRow {
  id: string;
  context_id: string;
  chain_id: string;
  address: string;
  status: string;
  error_code: string | null;
  error_message: string | null;
  result_json: string | null;
  created_at: string;
  updated_at: string;
}

export function createTask(id: string, contextId: string, chainId: string, address: string): TaskRow {
  const stmt = getDb().prepare(`
    INSERT INTO tasks (id, context_id, chain_id, address, status)
    VALUES (?, ?, ?, ?, 'submitted')
  `);
  stmt.run(id, contextId, chainId, address.toLowerCase());
  return getTask(id)!;
}

export function updateTaskStatus(
  id: string,
  status: string,
  extra?: { errorCode?: string; errorMessage?: string; resultJson?: string }
): void {
  const sets = ["status = ?", "updated_at = datetime('now')"];
  const params: unknown[] = [status];

  if (extra?.errorCode !== undefined) {
    sets.push("error_code = ?");
    params.push(extra.errorCode);
  }
  if (extra?.errorMessage !== undefined) {
    sets.push("error_message = ?");
    params.push(extra.errorMessage);
  }
  if (extra?.resultJson !== undefined) {
    sets.push("result_json = ?");
    params.push(extra.resultJson);
  }

  params.push(id);
  getDb().prepare(`UPDATE tasks SET ${sets.join(", ")} WHERE id = ?`).run(...params);
}

export function getTask(id: string): TaskRow | undefined {
  return getDb().prepare("SELECT * FROM tasks WHERE id = ?").get(id) as TaskRow | undefined;
}

// ── Analysis Cache ─────────────────────────────────────────────────

export interface AnalysisCacheRow {
  chain_id: string;
  address: string;
  is_proxy: number;
  impl_address: string | null;
  compiler_version: string | null;
  overall_risk: string | null;
  adjusted_risk: string | null;
  result_json: string;
  created_at: string;
}

export function getCachedAnalysis(chainId: string, address: string): AnalysisCacheRow | undefined {
  return getDb().prepare(
    "SELECT * FROM analysis_cache WHERE chain_id = ? AND address = ?"
  ).get(chainId, address.toLowerCase()) as AnalysisCacheRow | undefined;
}

export function cacheAnalysis(
  chainId: string,
  address: string,
  isProxy: boolean,
  implAddress: string | null,
  compilerVersion: string | null,
  overallRisk: string,
  adjustedRisk: string,
  resultJson: string
): void {
  getDb().prepare(`
    INSERT OR REPLACE INTO analysis_cache
      (chain_id, address, is_proxy, impl_address, compiler_version, overall_risk, adjusted_risk, result_json)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(chainId, address.toLowerCase(), isProxy ? 1 : 0, implAddress, compilerVersion, overallRisk, adjustedRisk, resultJson);
}

// ── Etherscan Cache ────────────────────────────────────────────────

export interface EtherscanCacheRow {
  chain_id: string;
  address: string;
  raw_json: string;
  is_verified: number;
  is_proxy: number;
  impl_address: string | null;
  compiler_version: string | null;
  fetched_at: string;
}

export function getCachedFetch(chainId: string, address: string): EtherscanCacheRow | undefined {
  return getDb().prepare(
    "SELECT * FROM etherscan_cache WHERE chain_id = ? AND address = ?"
  ).get(chainId, address.toLowerCase()) as EtherscanCacheRow | undefined;
}

export function cacheFetch(
  chainId: string,
  address: string,
  rawJson: string,
  isVerified: boolean,
  isProxy: boolean,
  implAddress: string | null,
  compilerVersion: string | null
): void {
  getDb().prepare(`
    INSERT OR REPLACE INTO etherscan_cache
      (chain_id, address, raw_json, is_verified, is_proxy, impl_address, compiler_version)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(chainId, address.toLowerCase(), rawJson, isVerified ? 1 : 0, isProxy ? 1 : 0, implAddress, compilerVersion);
}
