# Slither Scan

Static analysis for Solidity contracts using [slither-analyzer](https://github.com/crytic/slither). Outputs LLM-friendly JSON with tiered detail by severity.

## Prerequisites

- **slither** — install via `uv tool install slither-analyzer`
- **solc** — must match the pragma version of the target contract (e.g. `solc` 0.6.12 for USDC)

## TypeScript Module (Recommended)

`src/utils/slither-analysis.ts` is the programmatic API. It runs slither on both proxy and implementation contracts and produces a single combined JSON output.

### CLI Usage

```bash
pnpm slither-scan <chainId-address>
```

```bash
# Scan USDC on Base (proxy + implementation automatically detected)
pnpm slither-scan 8453-0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913
```

The module automatically:
- Detects the entry `.sol` file from `input.json` source keys
- Detects whether an `implementation/` subdirectory exists (proxy contract)
- Runs slither on both proxy and implementation
- Combines results into a single JSON with `overall_risk` triage signal

### Programmatic Usage

```ts
import { analyzeContracts } from "./utils/slither-analysis.js";
import { extractContract } from "./utils/sol-extractor.js";

const extraction = await extractContract("0x833589...", "8453");
const result = await analyzeContracts(extraction);
console.log(result.overall_risk); // "low" | "review" | "critical" | "error"
```

## Bash Script (Manual Alternative)

`scripts/slither-scan.sh` is a standalone bash script for scanning a single contract directory. Requires `jq`.

### Usage

```bash
./scripts/slither-scan.sh <contract-dir> <entry-sol>
```

### Examples

```bash
# Scan the USDC implementation on Base
./scripts/slither-scan.sh \
  8453-0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913/implementation \
  v2/FiatTokenV2_2.sol

# Scan the USDC proxy on Base
./scripts/slither-scan.sh \
  8453-0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913 \
  v1/FiatTokenProxy.sol
```

## Output Format

The script outputs a single JSON object designed for LLM consumption:

```json
{
  "success": true,
  "contract": "v2/FiatTokenV2_2.sol",
  "summary": {
    "total": 49,
    "high": 0,
    "medium": 0,
    "low": 9,
    "informational": 40
  },
  "critical_findings": [],
  "low_findings": [...],
  "informational_count": 40
}
```

### Fields

| Field | Description |
|---|---|
| `summary` | Counts by severity — gives an LLM instant triage signal |
| `critical_findings` | High/Medium findings with **full detail**: check ID, description, and source locations (file, lines, contract, function) |
| `low_findings` | Low severity — description only, no source mapping bloat |
| `informational_count` | Just a count — informational findings are noise for decision-making |

### Critical Finding Detail

When a High or Medium finding exists, it includes source locations so an LLM can reason about context:

```json
{
  "check": "reentrancy-eth",
  "impact": "High",
  "confidence": "Medium",
  "description": "SomeContract.withdraw() sends eth to arbitrary user...",
  "locations": [
    {
      "type": "function",
      "name": "withdraw",
      "file": "contracts/Vault.sol",
      "lines": [45, 46, 47],
      "contract": "Vault",
      "function": "withdraw(uint256)"
    }
  ]
}
```

## Design Decisions

- **`--exclude-dependencies`** strips OpenZeppelin / third-party library noise so findings focus on the actual project code
- **`--solc-disable-warnings`** suppresses compiler warnings on stderr
- **`2>/dev/null`** redirects slither's INFO logging so only clean JSON reaches stdout
- **Tiered detail** keeps output compact — an LLM doesn't need source mappings for naming convention violations, but absolutely needs them for reentrancy bugs
- **`lines[:3]`** truncates line arrays to the first 3 entries to avoid bloating the output for large functions

## LLM Decision Heuristic

A consuming LLM can apply a simple rule:

| Condition | Action |
|---|---|
| Any **High** impact finding | Do not interact — investigate further |
| Any **Medium** impact finding | Review the `locations` detail before proceeding |
| Only **Low** / **Informational** | Generally safe — common in production contracts |
| `success: false` | Compilation failed — cannot assess safety |

## Slither Detector Reference

Full list of detectors and what they catch:
https://github.com/crytic/slither/wiki/Detector-Documentation
