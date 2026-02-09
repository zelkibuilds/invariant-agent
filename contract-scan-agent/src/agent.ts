/**
 * Simple agent module for natural language fallback.
 * Only used when the input doesn't contain a contract address.
 */

export interface AgentMessage {
  role: "user" | "assistant" | "system";
  content: string;
}

const HELP_TEXT =
  "I'm a smart contract security scanner. I use Slither static analysis to find vulnerabilities in verified contracts.\n\n" +
  "**How to use:**\n" +
  '- "Scan 0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913 on Base"\n' +
  '- "Analyze 0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48 on Ethereum"\n\n' +
  "Or provide structured params with `chainId` and `address` in the configuration.\n\n" +
  "**Supported chains:** Ethereum (1), Base (8453).";

export function generateHelpResponse(): string {
  return HELP_TEXT;
}
