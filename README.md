# Audit Agent

Smart contract security scanner that runs [Slither](https://github.com/crytic/slither) static analysis on verified EVM contracts. Exposed as an **A2A** (Agent-to-Agent) server and **MCP** server with **x402** payment gating.

## Workspace Structure

pnpm monorepo with two packages:

```
audit-agent/
  analyzer-toolkit/       # Library — Etherscan fetch, source extraction, Slither analysis
  contract-scan-agent/    # Application — A2A server, MCP server, pipeline orchestration
```

- **analyzer-toolkit** is a pure library: fetches verified source from Etherscan, extracts Solidity files, runs Slither, and applies false-positive heuristics.
- **contract-scan-agent** exposes a `scan_contract` tool over A2A (HTTP JSON-RPC) and MCP (stdio). It manages SQLite caching, concurrency limiting, and x402 payment gating.

## Prerequisites

- Node.js >= 18
- [pnpm](https://pnpm.io/) >= 9
- Python 3 with [slither-analyzer](https://github.com/crytic/slither) and [solc-select](https://github.com/crytic/solc-select) on PATH

## Getting Started

```bash
pnpm install
pnpm build
```

```bash
cd contract-scan-agent
cp .env.example .env   # Fill in at minimum ETHERSCAN_API_KEY
pnpm start:a2a         # A2A server on :3000
# or
pnpm start:mcp         # MCP server on stdio
```

## Environment Variables

| Variable | Required | Default | Description |
|----------|----------|---------|-------------|
| `ETHERSCAN_API_KEY` | Yes | — | Etherscan v2 API key |
| `DATABASE_PATH` | No | `./data/contract-scan.db` | SQLite file path |
| `MAX_CONCURRENT_ANALYSES` | No | `2` | Concurrent Slither processes |
| `SCAN_TIMEOUT_MS` | No | `120000` | Per-analysis timeout (ms) |
| `PRIVATE_KEY` | No | — | Wallet private key (for on-chain registration) |
| `PINATA_JWT` | No | — | Pinata JWT (for IPFS pinning) |
| `X402_PAYEE_ADDRESS` | No | — | Payment recipient address |
| `X402_PRICE` | No | `0.25` | Price per scan in USD (Base Sepolia) |

## Supported Chains

- Ethereum (chain ID `1`)
- Base (chain ID `8453`)

## License

[AGPL-3.0](LICENSE)
