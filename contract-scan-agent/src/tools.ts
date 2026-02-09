import { v4 as uuidv4 } from "uuid";
import { initDatabase } from "./db.js";
import { runAnalysisPipeline } from "./pipeline.js";
import { isChainSupported, isValidAddress } from "./input-parser.js";

// Ensure DB is initialized when tools are loaded standalone
try { initDatabase(); } catch { /* already initialized */ }

export const tools = [
  {
    name: "scan_contract",
    description:
      "Run a Slither static analysis on a verified smart contract. " +
      "Returns vulnerability findings with severity levels and false-positive annotations.",
    inputSchema: {
      type: "object" as const,
      properties: {
        address: {
          type: "string",
          description: "The contract address (0x...)",
        },
        chainId: {
          type: "string",
          description:
            'The chain ID — "1" for Ethereum or "8453" for Base',
        },
      },
      required: ["address", "chainId"],
    },
  },
];

export async function handleToolCall(
  name: string,
  args: Record<string, unknown>
): Promise<unknown> {
  switch (name) {
    case "scan_contract": {
      const address = args.address as string;
      const chainId = args.chainId as string;

      if (!address || !chainId) {
        return { error: "Both address and chainId are required" };
      }

      if (!isValidAddress(address)) {
        return { error: "Invalid contract address format" };
      }

      if (!isChainSupported(String(chainId))) {
        return { error: `Unsupported chainId: ${chainId}` };
      }

      const jobId = uuidv4();

      try {
        const result = await runAnalysisPipeline(jobId, chainId, address);
        return result;
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : String(err);
        return { error: msg };
      }
    }

    default:
      throw new Error(`Unknown tool: ${name}`);
  }
}
