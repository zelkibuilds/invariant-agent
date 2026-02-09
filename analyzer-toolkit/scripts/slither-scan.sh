#!/usr/bin/env bash
set -euo pipefail

# slither-scan.sh — Run slither static analysis on a contract directory
# and output LLM-friendly JSON with tiered detail by severity.
#
# Usage:
#   ./scripts/slither-scan.sh <contract-dir> <entry-sol>
#
# Examples:
#   ./scripts/slither-scan.sh 8453-0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913/implementation v2/FiatTokenV2_2.sol
#   ./scripts/slither-scan.sh 8453-0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913 v1/FiatTokenProxy.sol

CONTRACT_DIR="${1:?Usage: slither-scan.sh <contract-dir> <entry-sol>}"
ENTRY_SOL="${2:?Usage: slither-scan.sh <contract-dir> <entry-sol>}"

if [ ! -d "$CONTRACT_DIR" ]; then
  echo "Error: directory '$CONTRACT_DIR' not found" >&2
  exit 1
fi

if [ ! -f "$CONTRACT_DIR/$ENTRY_SOL" ]; then
  echo "Error: file '$CONTRACT_DIR/$ENTRY_SOL' not found" >&2
  exit 1
fi

for cmd in slither jq; do
  if ! command -v "$cmd" &>/dev/null; then
    echo "Error: '$cmd' is not installed" >&2
    exit 1
  fi
done

cd "$CONTRACT_DIR"

slither "$ENTRY_SOL" \
  --json - \
  --exclude-dependencies \
  --solc-disable-warnings \
  2>/dev/null | jq '{
  success: .success,
  contract: "'"$ENTRY_SOL"'",
  summary: {
    total: (.results.detectors | length),
    high: ([.results.detectors[] | select(.impact == "High")] | length),
    medium: ([.results.detectors[] | select(.impact == "Medium")] | length),
    low: ([.results.detectors[] | select(.impact == "Low")] | length),
    informational: ([.results.detectors[] | select(.impact == "Informational")] | length)
  },
  critical_findings: [.results.detectors[]
    | select(.impact == "High" or .impact == "Medium")
    | {
        check,
        impact,
        confidence,
        description,
        locations: [.elements[] | {
          type,
          name,
          file: .source_mapping.filename_relative,
          lines: .source_mapping.lines[:3],
          contract: (.type_specific_fields.parent?.type_specific_fields?.parent?.name // .type_specific_fields.parent?.name // null),
          function: (.type_specific_fields.parent?.signature // null)
        }]
      }
  ],
  low_findings: [.results.detectors[]
    | select(.impact == "Low")
    | { check, impact, confidence, description }
  ],
  informational_count: ([.results.detectors[] | select(.impact == "Informational")] | length)
}'
