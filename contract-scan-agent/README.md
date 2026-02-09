# Invariant

**Invariant** is your on-demand smart contract security auditor. Paste any verified contract address on Ethereum or Base and get a comprehensive Slither analysis in seconds — no setup, no subscriptions, just pay $0.50 per scan.

- **Instant results** — Full static analysis delivered in under a minute
- **Proxy-aware** — Automatically detects and scans implementation contracts
- **Signal over noise** — False positives are flagged and explained, so you focus on real issues
- **Severity breakdown** — Findings categorized as critical, high, medium, low, and informational
- **Structured output** — JSON response with findings, code locations, and `adjusted_risk` score
- **Agent-friendly** — Single tool `scan_contract(address, chainId)`, stateless, deterministic
- **Pay as you go** — No API keys, no accounts, just x402 payment (0.50 USDC)

Ideal for security checks in deployment pipelines, wallet risk scoring, pre-interaction due diligence, or manual audits.

## Live Endpoint

- **A2A Server**: https://invariant.fly.dev
- **Agent Card**: https://invariant.fly.dev/.well-known/agent-card.json
- **Health Check**: https://invariant.fly.dev/health

## Usage

Send a JSON-RPC 2.0 request to `POST /a2a`:

```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "method": "message/send",
  "params": {
    "message": {
      "role": "user",
      "parts": [
        { "type": "text", "text": "Scan 0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913 on Base" }
      ]
    }
  }
}
```

Or use structured params:

```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "method": "message/send",
  "params": {
    "message": { "role": "user", "parts": [] },
    "configuration": {
      "address": "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
      "chainId": "8453"
    }
  }
}
```

### Supported Chains

- Ethereum (chainId: 1)
- Base (chainId: 8453)

## x402 Payment

The `/a2a` endpoint requires x402 payment. Price: **$0.50 USDC** per scan on Base mainnet.

Payment flow:
1. First request returns `402 Payment Required` with payment instructions.
2. Sign an EIP-3009 authorization for the required amount.
3. Retry with `PAYMENT-SIGNATURE` header containing the signed payload.
4. Receive analysis results.

See `scripts/x402-client.mjs` for a working client example.

## Local Development

### Prerequisites

- Node.js 20+
- pnpm
- Python 3 with `slither-analyzer` and `solc-select`

### Setup

```bash
pnpm install
```

### Environment

Create `contract-scan-agent/.env`:

```env
ETHERSCAN_API_KEY=your_etherscan_key
X402_PAYEE_ADDRESS=your_wallet_address
X402_PRICE=$0.50
```

### Run

```bash
pnpm start:a2a
```

Test locally: http://localhost:3000/.well-known/agent-card.json

## Deployment

Deployed on Fly.io. See `DEPLOYMENT.md` in the repo root for details.

```bash
fly deploy
```

## Resources

- [ERC-8004 Standard](https://eips.ethereum.org/EIPS/eip-8004)
- [x402 Protocol](https://docs.x402.org)
- [Slither Documentation](https://github.com/crytic/slither)
