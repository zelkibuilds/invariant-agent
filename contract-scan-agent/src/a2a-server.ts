import "dotenv/config";
import express, { Request, Response } from "express";
import { v4 as uuidv4 } from "uuid";
import { paymentMiddleware, x402ResourceServer } from "@x402/express";
import { HTTPFacilitatorClient } from "@x402/core/server";
import { ExactEvmScheme } from "@x402/evm/exact/server";
import {
  bazaarResourceServerExtension,
  declareDiscoveryExtension,
} from "@x402/extensions/bazaar";
import { facilitator as cdpFacilitator } from "@coinbase/x402";
import { initDatabase, createTask, getTask, updateTaskStatus } from "./db.js";
import { parseInput, getChainName, isChainSupported, isValidAddress } from "./input-parser.js";
import { runAnalysisPipeline, analysisSemaphore } from "./pipeline.js";
import { AnalysisError, AnalysisErrorCode } from "./errors.js";
import type { CombinedAnalysisResult } from "analyzer-toolkit";

// ── Database ───────────────────────────────────────────────────────

initDatabase();

// ── Express ────────────────────────────────────────────────────────

const app = express();
app.use(express.json({ limit: "256kb" }));

// ── x402 payment middleware ────────────────────────────────────────

const PAYEE_ADDRESS = process.env.X402_PAYEE_ADDRESS;
if (!PAYEE_ADDRESS) {
  throw new Error("X402_PAYEE_ADDRESS is required");
}
const X402_NETWORK = "eip155:8453";
const hasCdpKeys = Boolean(
  process.env.CDP_API_KEY_ID && process.env.CDP_API_KEY_SECRET
);

const primerFacilitator = new HTTPFacilitatorClient({
  url: "https://x402.primer.systems",
});

if (!hasCdpKeys) {
  primerFacilitator.getSupported = async () => {
    const response = await fetch(`${primerFacilitator.url}/supported`);
    if (!response.ok) {
      const errorText = await response.text().catch(() => response.statusText);
      throw new Error(
        `Facilitator getSupported failed (${response.status}): ${errorText}`
      );
    }
    const data = await response.json();
    if (data && Array.isArray(data.kinds)) {
      return data;
    }
    if (data && Array.isArray(data.networks)) {
      return {
        kinds: data.networks.map((network: { x402Version: number; network: string }) => ({
          x402Version: network.x402Version,
          scheme: data.scheme || "exact",
          network: network.network,
        })),
        extensions: data.extensions || [],
      };
    }
    throw new Error("Facilitator getSupported failed: unrecognized response format");
  };
}

const facilitatorClient = hasCdpKeys
  ? new HTTPFacilitatorClient(cdpFacilitator)
  : primerFacilitator;
const evmScheme = new ExactEvmScheme();
const x402Server = new x402ResourceServer(facilitatorClient)
  .register(X402_NETWORK, evmScheme)
  .registerExtension(bazaarResourceServerExtension);

app.use(
  paymentMiddleware(
    {
      "POST /a2a": {
        accepts: [
          {
            scheme: "exact",
            price: process.env.X402_PRICE || "$0.25",
            network: X402_NETWORK,
            payTo: PAYEE_ADDRESS,
          },
        ],
        description:
          "Smart contract security audit via Slither static analysis",
        mimeType: "application/json",
        extensions: {
          ...declareDiscoveryExtension({
            input: {
              jsonrpc: "2.0",
              method: "message/send",
              params: {
                message: {
                  role: "user",
                  parts: [
                    {
                      type: "text",
                      text: "Scan 0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913 on Base",
                    },
                  ],
                },
                configuration: {
                  chainId: "8453",
                  streaming: false,
                },
              },
              id: "request-1",
            },
            inputSchema: {
              type: "object",
              properties: {
                jsonrpc: { type: "string", enum: ["2.0"] },
                method: {
                  type: "string",
                  enum: ["message/send", "tasks/get", "tasks/cancel"],
                },
                params: { type: "object" },
                id: { type: ["string", "number"] },
              },
              required: ["jsonrpc", "method", "params", "id"],
            },
            bodyType: "json",
            output: {
              example: {
                id: "task-uuid",
                contextId: "context-uuid",
                status: "completed",
                messages: [
                  {
                    role: "agent",
                    parts: [
                      {
                        type: "text",
                        text:
                          "Security analysis complete. See artifact for full JSON.",
                      },
                    ],
                  },
                ],
                artifacts: [
                  {
                    name: "analysis-result",
                    parts: [{ type: "text", text: "{...}" }],
                  },
                ],
              },
              schema: {
                type: "object",
                properties: {
                  id: { type: "string" },
                  contextId: { type: "string" },
                  status: { type: "string" },
                  messages: { type: "array" },
                  artifacts: { type: "array" },
                },
                required: ["id", "contextId", "status", "messages", "artifacts"],
              },
            },
          }),
        },
      },
    },
    x402Server
  )
);

// ── Routes ─────────────────────────────────────────────────────────

app.get("/.well-known/agent-card.json", async (_req: Request, res: Response) => {
  const agentCard = await import(
    "../.well-known/agent-card.json",
    { assert: { type: "json" } }
  );
  res.json(agentCard.default);
});

app.get("/.well-known/agent-registration.json", async (_req: Request, res: Response) => {
  const agentRegistration = await import(
    "../.well-known/agent-registration.json",
    { assert: { type: "json" } }
  );
  res.json(agentRegistration.default);
});

app.get("/health", (_req: Request, res: Response) => {
  res.json({
    status: "ok",
    running: analysisSemaphore.running,
    queued: analysisSemaphore.waiting,
  });
});

app.post("/a2a", async (req: Request, res: Response) => {
  const { jsonrpc, method, params, id } = req.body;

  if (jsonrpc !== "2.0") {
    return res.json({
      jsonrpc: "2.0",
      error: { code: -32600, message: "Invalid Request" },
      id,
    });
  }

  try {
    const result = await handleMethod(method, params, req, res);
    if (result !== null) {
      res.json({ jsonrpc: "2.0", result, id });
    }
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Internal error";
    res.json({
      jsonrpc: "2.0",
      error: { code: -32603, message },
      id,
    });
  }
});

// ── Method router ──────────────────────────────────────────────────

async function handleMethod(
  method: string,
  params: Record<string, unknown>,
  req: Request,
  res: Response
) {
  switch (method) {
    case "message/send":
      return handleMessageSend(params, req, res);
    case "tasks/get":
      return handleTasksGet(params as { taskId: string });
    case "tasks/cancel":
      return handleTasksCancel(params as { taskId: string });
    default:
      throw new Error(`Method not found: ${method}`);
  }
}

// ── message/send ───────────────────────────────────────────────────

async function handleMessageSend(
  params: Record<string, unknown>,
  req: Request,
  res: Response
) {
  const message = params.message as {
    role: string;
    parts: Array<{ type: string; text?: string }>;
  };
  const configuration = params.configuration as Record<string, unknown> | undefined;
  const streaming = (configuration?.streaming as boolean) ?? false;

  const contextId = (configuration?.contextId as string) || uuidv4();
  const taskId = uuidv4();

  // Extract text from message parts
  const userText = message.parts
    .filter((p) => p.type === "text" && p.text)
    .map((p) => p.text)
    .join("\n");

  // Parse input: structured params or natural language
  const parsed = parseInput(userText, configuration);

  if (!parsed) {
    // No address found — return help text
    const helpTask = {
      id: taskId,
      contextId,
      status: "completed" as const,
      messages: [
        { role: "user" as const, parts: [{ type: "text" as const, text: userText }] },
        {
          role: "agent" as const,
          parts: [
            {
              type: "text" as const,
              text:
                "I can analyze smart contracts for security vulnerabilities using Slither static analysis.\n\n" +
                "**Usage:**\n" +
                '- "Scan 0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913 on Base"\n' +
                '- "Analyze 0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48 on Ethereum"\n\n' +
                "Or send structured params: `{ chainId: \"8453\", address: \"0x...\" }`\n\n" +
                "Supported chains: Ethereum (1), Base (8453).",
            },
          ],
        },
      ],
      artifacts: [],
    };
    return helpTask;
  }

  const { address, chainId } = parsed;

  if (!isValidAddress(address)) {
    return {
      id: taskId,
      contextId,
      status: "failed" as const,
      messages: [
        { role: "user" as const, parts: [{ type: "text" as const, text: userText }] },
        {
          role: "agent" as const,
          parts: [
            {
              type: "text" as const,
              text: `Invalid contract address: ${address}. Expected a 0x-prefixed 40-byte hex string.`,
            },
          ],
        },
      ],
      artifacts: [
        {
          name: "error",
          parts: [
            {
              type: "text" as const,
              text: JSON.stringify({
                error_code: AnalysisErrorCode.INVALID_INPUT,
                message: "Invalid contract address",
                retryable: false,
              }),
            },
          ],
        },
      ],
    };
  }

  if (!isChainSupported(chainId)) {
    return {
      id: taskId,
      contextId,
      status: "failed" as const,
      messages: [
        { role: "user" as const, parts: [{ type: "text" as const, text: userText }] },
        {
          role: "agent" as const,
          parts: [
            {
              type: "text" as const,
              text: `Chain ${chainId} is not supported. Supported chains: Ethereum (1), Base (8453).`,
            },
          ],
        },
      ],
      artifacts: [
        {
          name: "error",
          parts: [
            {
              type: "text" as const,
              text: JSON.stringify({
                error_code: AnalysisErrorCode.UNSUPPORTED_CHAIN,
                message: `Chain ${chainId} is not supported`,
                retryable: false,
              }),
            },
          ],
        },
      ],
    };
  }

  const chainName = getChainName(chainId);

  // Create task in DB
  createTask(taskId, contextId, chainId, address);

  if (streaming) {
    let clientClosed = false;
    let finished = false;
    req.on("close", () => {
      if (finished) return;
      clientClosed = true;
      updateTaskStatus(taskId, "canceled");
    });

    // SSE streaming response
    res.setHeader("Content-Type", "text/event-stream");
    res.setHeader("Cache-Control", "no-cache");
    res.setHeader("Connection", "keep-alive");
    res.flushHeaders();

    const sendEvent = (task: Record<string, unknown>) => {
      if (clientClosed || res.writableEnded) return;
      res.write(`data: ${JSON.stringify({ jsonrpc: "2.0", result: task })}\n\n`);
    };

    // Send initial working state
    sendEvent({
      id: taskId,
      contextId,
      status: "working",
      messages: [
        { role: "user", parts: [{ type: "text", text: userText }] },
        {
          role: "agent",
          parts: [
            {
              type: "text",
              text: `Starting security analysis of \`${address}\` on ${chainName}...`,
            },
          ],
        },
      ],
      artifacts: [],
    });

    try {
        const result = await runAnalysisPipeline(
          taskId,
          chainId,
          address,
          (stage, detail) => {
            sendEvent({
            id: taskId,
            contextId,
            status: "working",
            messages: [
              { role: "user", parts: [{ type: "text", text: userText }] },
              {
                role: "agent",
                parts: [{ type: "text", text: `[${stage}] ${detail || ""}` }],
              },
            ],
            artifacts: [],
          });
        }
      );

      const summary = formatResultSummary(result, address, chainName);
      const completedTask = {
        id: taskId,
        contextId,
        status: "completed",
        messages: [
          { role: "user", parts: [{ type: "text", text: userText }] },
          { role: "agent", parts: [{ type: "text", text: summary }] },
        ],
        artifacts: [
          {
            name: "analysis-result",
            parts: [{ type: "text", text: JSON.stringify(result, null, 2) }],
          },
        ],
      };

      finished = true;
      sendEvent(completedTask);
    } catch (err) {
      const errorMsg =
        err instanceof AnalysisError
          ? err.message
          : err instanceof Error
            ? err.message
            : "Internal error";
      const status =
        err instanceof AnalysisError && err.code === AnalysisErrorCode.TASK_CANCELED
          ? "canceled"
          : "failed";

      finished = true;
      const failureText =
        status === "canceled" ? `Analysis canceled: ${errorMsg}` : `Analysis failed: ${errorMsg}`;
      sendEvent({
        id: taskId,
        contextId,
        status,
        messages: [
          { role: "user", parts: [{ type: "text", text: userText }] },
          { role: "agent", parts: [{ type: "text", text: failureText }] },
        ],
        artifacts:
          err instanceof AnalysisError
            ? [{ name: "error", parts: [{ type: "text", text: JSON.stringify(err.toJSON()) }] }]
            : [],
      });
    }

    res.write("data: [DONE]\n\n");
    res.end();
    return null;
  }

  // Non-streaming response
  try {
    const result = await runAnalysisPipeline(taskId, chainId, address);
    const summary = formatResultSummary(result, address, chainName);

    return {
      id: taskId,
      contextId,
      status: "completed",
      messages: [
        { role: "user", parts: [{ type: "text", text: userText }] },
        { role: "agent", parts: [{ type: "text", text: summary }] },
      ],
      artifacts: [
        {
          name: "analysis-result",
          parts: [{ type: "text", text: JSON.stringify(result, null, 2) }],
        },
      ],
    };
  } catch (err) {
    const errorMsg =
      err instanceof AnalysisError
        ? err.message
        : err instanceof Error
          ? err.message
          : "Internal error";

    const status =
      err instanceof AnalysisError && err.code === AnalysisErrorCode.TASK_CANCELED
        ? "canceled"
        : "failed";

    updateTaskStatus(taskId, status, { errorMessage: errorMsg });

    const failureText =
      status === "canceled" ? `Analysis canceled: ${errorMsg}` : `Analysis failed: ${errorMsg}`;

    return {
      id: taskId,
      contextId,
      status,
      messages: [
        { role: "user", parts: [{ type: "text", text: userText }] },
        { role: "agent", parts: [{ type: "text", text: failureText }] },
      ],
      artifacts:
        err instanceof AnalysisError
          ? [{ name: "error", parts: [{ type: "text", text: JSON.stringify(err.toJSON()) }] }]
          : [],
    };
  }
}

// ── tasks/get ──────────────────────────────────────────────────────

async function handleTasksGet(params: { taskId: string }) {
  const task = getTask(params.taskId);
  if (!task) {
    throw new Error("Task not found");
  }

  return {
    id: task.id,
    contextId: task.context_id,
    status: task.status,
    messages: [],
    artifacts: task.result_json
      ? [{ name: "analysis-result", parts: [{ type: "text", text: task.result_json }] }]
      : [],
  };
}

// ── tasks/cancel ───────────────────────────────────────────────────

async function handleTasksCancel(params: { taskId: string }) {
  const task = getTask(params.taskId);
  if (!task) {
    throw new Error("Task not found");
  }
  updateTaskStatus(params.taskId, "canceled");
  return { ...task, status: "canceled" };
}

// ── Helpers ────────────────────────────────────────────────────────

function formatResultSummary(
  result: CombinedAnalysisResult,
  address: string,
  chainName: string
): string {
  const riskLabel: Record<string, string> = {
    critical: "RED",
    review: "YELLOW",
    low: "GREEN",
    error: "ERROR",
  };

  const lines = [
    `**Security Analysis: \`${address}\` on ${chainName}**\n`,
    `Risk Level: ${riskLabel[result.adjusted_risk] || result.adjusted_risk} (${result.adjusted_risk})`,
    `Proxy: ${result.isProxy ? "Yes" : "No"}`,
  ];

  const proxy = result.proxy;
  if (proxy.success) {
    lines.push(
      `\nFindings: ${proxy.summary.high} high, ${proxy.summary.medium} medium, ${proxy.summary.low} low, ${proxy.summary.informational} info`
    );
    lines.push(
      `After FP filter: ${proxy.adjusted_summary.high} high, ${proxy.adjusted_summary.medium} medium, ${proxy.adjusted_summary.low} low`
    );
  }

  lines.push("\nSee the attached artifact for the full analysis JSON.");

  return lines.join("\n");
}

// ── Start ──────────────────────────────────────────────────────────

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`A2A Server running on http://localhost:${PORT}`);
  console.log(`Agent Card: http://localhost:${PORT}/.well-known/agent-card.json`);
  console.log(`Health: http://localhost:${PORT}/health`);
});
