const CHAIN_ALIASES: Record<string, string> = {
  ethereum: "1",
  eth: "1",
  mainnet: "1",
  base: "8453",
};

const CHAIN_NAMES: Record<string, string> = {
  "1": "Ethereum",
  "8453": "Base",
};

const SUPPORTED_CHAINS = new Set(["1", "8453"]);

const ADDRESS_RE = /0x[a-fA-F0-9]{40}/;
const CHAIN_ID_RE = /\b(?:chain(?:\s*id)?\s+|on\s+|in\s+chain\s+)(\d+)\b/i;

export interface ParsedInput {
  address: string;
  chainId: string;
}

/**
 * Parse analysis parameters from A2A request.
 * Tries structured params first, then falls back to regex on message text.
 */
export function parseInput(
  message: string,
  configuration?: Record<string, unknown>
): ParsedInput | null {
  // Try structured params first
  if (configuration) {
    const address = configuration.address as string | undefined;
    const chainId = configuration.chainId as string | undefined;
    if (address && chainId) {
      return { address: address.toLowerCase(), chainId: String(chainId) };
    }
  }

  // Fallback: regex parse from message text
  const addressMatch = message.match(ADDRESS_RE);
  if (!addressMatch) return null;

  const address = addressMatch[0].toLowerCase();

  // Try to find chain from text
  const lowerMsg = message.toLowerCase();

  // Check chain aliases (name-based: "on base", "on ethereum", etc.)
  for (const [alias, id] of Object.entries(CHAIN_ALIASES)) {
    if (lowerMsg.includes(alias)) {
      return { address, chainId: id };
    }
  }

  // Check numeric chain ID patterns: "chain 1", "in chain 8453", "on 1"
  const chainIdMatch = message.match(CHAIN_ID_RE);
  if (chainIdMatch) {
    return { address, chainId: chainIdMatch[1] };
  }

  // Default to Ethereum mainnet
  return { address, chainId: "1" };
}

export function isValidAddress(address: string): boolean {
  return /^0x[a-fA-F0-9]{40}$/.test(address);
}

export function isChainSupported(chainId: string): boolean {
  return SUPPORTED_CHAINS.has(chainId);
}

export function getChainName(chainId: string): string {
  return CHAIN_NAMES[chainId] || `chain ${chainId}`;
}
