# analyzer-toolkit

Solidity contract extraction and slither static analysis toolkit. Fetches verified contract sources from Etherscan, extracts them to disk, and runs [slither](https://github.com/crytic/slither) static analysis with LLM-friendly JSON output.

## Prerequisites

- **Node.js** >= 18 (for native `fetch`)
- **slither** — `uv tool install slither-analyzer`
- **solc** — must match the pragma version of the target contract

## Setup

```bash
pnpm install
```

## CLI Usage

### Extract contract sources

```bash
pnpm extract <contract-address> <chain-id>
```

Fetches the Standard JSON Input from Etherscan, writes `.sol` files and `input.json` to a `<chainId>-<address>/` directory. Automatically detects and extracts proxy implementation contracts.

```bash
# Extract USDC on Base
pnpm extract 0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913 8453
```

### Run slither analysis

```bash
pnpm slither-scan <chainId-address>
```

Runs slither on an already-extracted contract directory. Outputs tiered JSON with findings grouped by severity.

```bash
# Analyze the extracted USDC contract
pnpm slither-scan 8453-0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913
```

Use `--json` to also write results to `slither-report.json` in the contract directory:

```bash
pnpm slither-scan --json 8453-0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913
```

## Programmatic API

```ts
import { extractContract } from "./utils/sol-extractor.js";
import { analyzeContracts } from "./utils/slither-analysis.js";

const extraction = await extractContract("0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913", "8453");
const result = await analyzeContracts(extraction);

console.log(result.overall_risk); // "low" | "review" | "critical" | "error"
```

## Bash Script (Manual Alternative)

A standalone bash script is also available for scanning a single contract directory. Requires `jq`.

```bash
./scripts/slither-scan.sh <contract-dir> <entry-sol>
```

See `scripts/SLITHER-SCAN.md` for full documentation.
