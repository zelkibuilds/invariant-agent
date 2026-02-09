# Deployment Guide

## System Requirements

The server needs:
- **Node.js 20+**
- **Python 3** with `slither-analyzer` and `solc-select` installed
- **2+ GB RAM** — Slither can use ~500MB-1GB per analysis, and we allow 2 concurrent
- **Persistent disk** — SQLite database + solc artifacts (~50MB per version)

## Where to Host

### Fly.io (recommended)

Best fit for this workload: single-process Node app with a persistent volume for SQLite.

**Why Fly.io:**
- Persistent volumes for SQLite (no external DB needed)
- Auto-stop/auto-start (only pay when receiving requests)
- Simple Docker-based deployment
- `performance-2x` machine: 2 vCPU, 4GB RAM — enough for 2 concurrent Slither analyses

**Setup:**

```sh
# Install flyctl
curl -L https://fly.io/install.sh | sh

# From the audit-agent/ root
fly launch --no-deploy

# Create persistent volume for SQLite + solc artifacts
fly volumes create data --size 10 --region iad

# Set secrets
fly secrets set ETHERSCAN_API_KEY=<key>
fly secrets set X402_PAYEE_ADDRESS=<address>
fly secrets set X402_PRICE='$0.25'

# Deploy
fly deploy
```

**fly.toml** (create at repo root):

```toml
app = "audit-agent"
primary_region = "iad"

[build]

[env]
  DATABASE_PATH = "/data/contract-scan.db"
  NODE_ENV = "production"
  MAX_CONCURRENT_ANALYSES = "2"
  SCAN_TIMEOUT_MS = "120000"

[http_service]
  internal_port = 3000
  force_https = true
  auto_stop_machines = "stop"
  auto_start_machines = true
  min_machines_running = 0

[[vm]]
  size = "performance-2x"
  memory = "4gb"

[mounts]
  source = "data"
  destination = "/data"
```

### Railway

Alternative if you prefer a simpler UI. Supports Docker deployments with persistent volumes.

```sh
# Install Railway CLI
npm i -g @railway/cli

railway login
railway init
railway volume add --mount /data
railway up
```

Set env vars in the Railway dashboard. Use the Dockerfile as-is.

### VPS (DigitalOcean, Hetzner, etc.)

For full control. Minimum spec: 2 vCPU, 4GB RAM.

```sh
# On the VPS
apt-get update && apt-get install -y python3 python3-pip git
pip3 install slither-analyzer solc-select
solc-select install 0.8.28 0.8.20 0.6.12  # pre-install common versions

# Install Node.js 20
curl -fsSL https://deb.nodesource.com/setup_20.x | bash -
apt-get install -y nodejs
corepack enable

# Clone, build, run
git clone <repo> /opt/audit-agent
cd /opt/audit-agent
pnpm install && pnpm build
mkdir -p /data

DATABASE_PATH=/data/contract-scan.db \
ETHERSCAN_API_KEY=<key> \
node contract-scan-agent/dist/a2a-server.js
```

Use systemd or pm2 to keep it running. Put nginx or caddy in front for TLS.

## Docker

The included `Dockerfile` handles everything:

```sh
docker build -t audit-agent .
docker run -p 3000:3000 \
  -v audit-data:/data \
  -e ETHERSCAN_API_KEY=<key> \
  -e X402_PAYEE_ADDRESS=<address> \
  audit-agent
```

The image pre-installs 16 common solc versions. If a contract uses a version not pre-installed, `ensureSolcVersion()` will install it at runtime via `solc-select` (adds ~5-10s to the first analysis for that version). The installed binary is stored in the container's home directory — mount a volume to `/home/node/.solc-select/` if you want persistence across container restarts.

## Post-Deployment Checklist

1. **Update agent-card.json** — change `url` from `http://localhost:3000` to the production URL
2. **Re-register on ERC-8004** — run `pnpm register` with updated endpoint URLs in `register.ts`
3. **Verify health** — `curl https://<domain>/health` should return `{"status":"ok","running":0,"queued":0}`
4. **Test a scan** — send a JSON-RPC request to `POST /a2a`:
   ```sh
   curl -X POST https://<domain>/a2a \
     -H 'Content-Type: application/json' \
     -d '{
       "jsonrpc": "2.0",
       "id": 1,
       "method": "message/send",
       "params": {
         "message": {
           "role": "user",
           "parts": [{"type": "text", "text": "Scan 0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48 on Ethereum"}]
         }
       }
     }'
   ```
5. **Check SQLite** — verify the database was created at the configured path

## Pricing

Per-scan compute cost: ~$0.02-0.05 (mostly Slither CPU time). Recommended x402 price: **$0.25/scan** for a healthy margin. Adjust via `X402_PRICE` env var.

## Monitoring

- `GET /health` returns `{ status, running, queued }` — running/queued reflect the semaphore state
- SQLite `tasks` table has status history for all requests
- Slither output goes to stderr — capture container logs for debugging

## Scaling Notes

- SQLite is the bottleneck at scale — fine for single-instance, not horizontally scalable
- If you need multiple instances: switch to Postgres/Turso for the DB, use a shared filesystem or object storage for solc artifacts
- The semaphore is in-process — each instance manages its own concurrency independently
