/**
 * ERC-8004 Agent Registration Script
 * 
 * Uses the Agent0 SDK (https://sdk.ag0.xyz/) for registration.
 * The SDK handles:
 * - Two-step registration flow (mint → upload → setAgentURI)
 * - IPFS uploads via Pinata
 * - Proper metadata format with registrations array
 * 
 * Requirements:
 * - PRIVATE_KEY in .env (wallet with ETH for gas)
 * - PINATA_JWT in .env (for IPFS uploads)
 * - RPC_URL in .env (optional, defaults to public endpoint)
 * 
 * Run with: npm run register
 */

import 'dotenv/config';
import { SDK } from 'agent0-sdk';

// ============================================================================
// Agent Configuration
// ============================================================================

const AGENT_CONFIG = {
  name: 'Invariant',
  description: 'On-demand smart contract security auditor. Slither analysis for any verified contract on Ethereum or Base in seconds. Returns structured JSON with findings, severity levels, code locations, and adjusted_risk score. Proxy-aware with automatic implementation detection. False positives flagged. Single tool: scan_contract(address, chainId). Stateless, deterministic, no auth — just x402 payment ($0.50 USDC). Ideal for pre-interaction checks, due diligence, or audit triage.',
  image: 'https://white-binding-planarian-348.mypinata.cloud/ipfs/bafybeiaelur6trujpbu2ho2tgsqum6qgbevjewvte35u2mpvaxdoslrbly',
  a2aEndpoint: 'https://invariant.fly.dev/.well-known/agent-card.json',
};

// ============================================================================
// Main Registration Flow
// ============================================================================

async function main() {
  // Validate environment
  const privateKey = process.env.PRIVATE_KEY;
  if (!privateKey) {
    throw new Error('PRIVATE_KEY not set in .env');
  }

  const pinataJwt = process.env.PINATA_JWT;
  if (!pinataJwt) {
    throw new Error('PINATA_JWT not set in .env');
  }

  const rpcUrl = process.env.RPC_URL || 'https://mainnet.base.org';

  // Initialize SDK
  console.log('🔧 Initializing Agent0 SDK...');
  const sdk = new SDK({
    chainId: 8453,
    rpcUrl,
    signer: privateKey,
    ipfs: 'pinata',
    pinataJwt,
  });

  // Create agent
  console.log('📝 Creating agent...');
  const agent = sdk.createAgent(
    AGENT_CONFIG.name,
    AGENT_CONFIG.description,
    AGENT_CONFIG.image
  );

  // Configure endpoints
  console.log('🔗 Setting A2A endpoint...');
  await agent.setA2A(AGENT_CONFIG.a2aEndpoint);

  // Configure trust models
  console.log('🔐 Setting trust models...');
  agent.setTrust(true, false, false);

  // Set status flags
  // Agent is production-ready
  agent.setActive(true);
  agent.setX402Support(true);

  // Optional: Add OASF skills and domains for better discoverability
  // Browse taxonomy: https://github.com/agntcy/oasf
  // agent.addSkill('natural_language_processing/natural_language_generation/summarization');
  // agent.addDomain('technology/software_engineering');

  // Register on-chain with IPFS
  console.log('⛓️  Registering agent on Base Mainnet...');
  console.log('   This will:');
  console.log('   1. Mint agent NFT on-chain');
  console.log('   2. Upload metadata to IPFS');
  console.log('   3. Set agent URI on-chain');
  console.log('');

  const txHandle = await agent.registerIPFS();
  const { result } = await txHandle.waitMined();

  // Output results
  console.log('');
  console.log('✅ Agent registered successfully!');
  console.log('');
  console.log('🆔 Agent ID:', result.agentId);
  console.log('📄 Agent URI:', result.agentURI);
  console.log('');
  console.log('🌐 View your agent on 8004scan:');
  const agentIdNum = result.agentId?.split(':')[1] || result.agentId;
  console.log(`   https://www.8004scan.io/agents/base/${agentIdNum}`);
  console.log('');
  console.log('📋 Agent registered on Base mainnet!');
}

main().catch((error) => {
  console.error('❌ Registration failed:', error.message || error);
  process.exit(1);
});
