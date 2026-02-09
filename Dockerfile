FROM node:20-slim

# Python + slither + solc-select
RUN apt-get update && apt-get install -y --no-install-recommends python3 python3-pip python3-venv git \
    && rm -rf /var/lib/apt/lists/*
RUN pip3 install --break-system-packages slither-analyzer solc-select

# Pin pnpm version
RUN corepack enable && corepack prepare pnpm@10.12.4 --activate

RUN mkdir -p /app /data /tmp/scans \
    && chown -R node:node /app /data /tmp/scans /home/node

USER node
ENV HOME=/home/node

# Pre-install common solc versions
RUN solc-select install 0.4.24 0.5.16 0.6.12 0.7.6 0.8.0 0.8.4 \
    0.8.9 0.8.13 0.8.17 0.8.19 0.8.20 0.8.21 0.8.24 0.8.26 0.8.27 0.8.28

WORKDIR /app

# Install deps first (layer cache for faster rebuilds)
COPY --chown=node:node package.json pnpm-workspace.yaml pnpm-lock.yaml .npmrc ./
COPY --chown=node:node analyzer-toolkit/package.json analyzer-toolkit/
COPY --chown=node:node contract-scan-agent/package.json contract-scan-agent/
RUN pnpm install --frozen-lockfile

# Copy source and build
COPY --chown=node:node . .
RUN pnpm build

ENV DATABASE_PATH=/data/contract-scan.db
ENV NODE_ENV=production
EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://localhost:3000/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "contract-scan-agent/dist/a2a-server.js"]
