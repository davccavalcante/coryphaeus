// Adoption bridges. Migrating onto Coryphaeus should cost two lines, so this module turns an existing
// OpenAI-style chat function or a Vercel AI SDK generateText call into the injectable AgentClient, and exposes
// the orchestrator itself as a framework-agnostic tool (the shape MCP servers and LLM tool-calling APIs expect)
// so a non-human entity can compose a fleet of models with a single call. Tool input is parsed defensively and
// the output is made JSON-safe; only a task and its hints are accepted, never agent registration from a model.

import { invariant } from "../errors.js";
import type { Coryphaeus, RunOptions } from "../orchestrator/index.js";
import type {
  AgentClient,
  AgentInvocation,
  AgentResult,
  Complexity,
  LatencyMode,
  RunResult,
  Task,
} from "../types.js";

/** One message in an OpenAI-style chat request. */
export interface ChatMessage {
  readonly role: "system" | "user" | "assistant";
  readonly content: string;
}

/** The request shape handed to a developer-supplied chat or generateText function. */
export interface AdapterRequest {
  readonly model: string;
  readonly system: string;
  readonly messages: readonly ChatMessage[];
  /** The raw task text, for callers that prefer a single prompt over a message array. */
  readonly task: string;
}

/** Token usage in the OpenAI-style chat response shape. */
export interface ChatUsage {
  readonly inputTokens?: number;
  readonly outputTokens?: number;
  readonly cachedTokens?: number;
}

/** An OpenAI-style chat response. */
export interface ChatResponse {
  readonly content: string;
  readonly usage?: ChatUsage;
  readonly confidence?: number;
}

/** A developer-supplied OpenAI-compatible chat function. */
export type ChatFunction = (request: AdapterRequest) => Promise<ChatResponse>;

/** The Vercel AI SDK generateText result shape (a subset). */
export interface VercelResult {
  readonly text: string;
  readonly usage?: {
    readonly inputTokens?: number;
    readonly outputTokens?: number;
    readonly cachedInputTokens?: number;
  };
  readonly confidence?: number;
}

/** A developer-supplied Vercel AI SDK generateText call. */
export type VercelGenerateText = (request: AdapterRequest) => Promise<VercelResult>;

/** Build the request an adapter hands to a provider: the role-scaffolded system, prior steps as assistant turns. */
export function toAdapterRequest(invocation: AgentInvocation): AdapterRequest {
  const messages: ChatMessage[] = invocation.priorContributions.map((contribution) => ({
    role: "assistant" as const,
    content: `[${contribution.role} via ${contribution.agent}] ${contribution.content}`,
  }));
  messages.push({ role: "user", content: invocation.task });
  return { model: invocation.agent.model, system: invocation.system, messages, task: invocation.task };
}

/** Wrap an OpenAI-style chat function as an {@link AgentClient}. */
export function agentClientFromChat(chat: ChatFunction): AgentClient {
  return {
    async invoke(invocation: AgentInvocation): Promise<AgentResult> {
      const response = await chat(toAdapterRequest(invocation));
      return {
        content: response.content,
        ...(response.usage?.inputTokens !== undefined ? { inputTokens: response.usage.inputTokens } : {}),
        ...(response.usage?.outputTokens !== undefined ? { outputTokens: response.usage.outputTokens } : {}),
        ...(response.usage?.cachedTokens !== undefined ? { cachedTokens: response.usage.cachedTokens } : {}),
        ...(response.confidence !== undefined ? { confidence: response.confidence } : {}),
      };
    },
  };
}

/** Wrap a Vercel AI SDK generateText call as an {@link AgentClient}. */
export function agentClientFromVercel(generateText: VercelGenerateText): AgentClient {
  return {
    async invoke(invocation: AgentInvocation): Promise<AgentResult> {
      const result = await generateText(toAdapterRequest(invocation));
      return {
        content: result.text,
        ...(result.usage?.inputTokens !== undefined ? { inputTokens: result.usage.inputTokens } : {}),
        ...(result.usage?.outputTokens !== undefined ? { outputTokens: result.usage.outputTokens } : {}),
        ...(result.usage?.cachedInputTokens !== undefined
          ? { cachedTokens: result.usage.cachedInputTokens }
          : {}),
        ...(result.confidence !== undefined ? { confidence: result.confidence } : {}),
      };
    },
  };
}

/** Recursively replace non-finite numbers with null so the value is safe to JSON-serialize. */
export function toJsonSafe(value: unknown): unknown {
  if (typeof value === "number") {
    return Number.isFinite(value) ? value : null;
  }
  if (Array.isArray(value)) {
    return value.map((item) => toJsonSafe(item));
  }
  if (value !== null && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value)) {
      out[key] = toJsonSafe(item);
    }
    return out;
  }
  return value;
}

/** The tool name an MCP server or LLM tool-calling API registers. */
export const ORCHESTRATE_TOOL_NAME = "coryphaeus_orchestrate";

function asObject(value: unknown, message: string): Record<string, unknown> {
  invariant(typeof value === "object" && value !== null && !Array.isArray(value), "INVALID_TASK", message);
  return value as Record<string, unknown>;
}

/** Defensively parse tool input from a model into a {@link Task}. */
export function parseOrchestrateInput(input: unknown): Task {
  const obj = asObject(input, "tool input must be an object");
  const taskText = obj["task"];
  invariant(
    typeof taskText === "string" && taskText.trim().length > 0,
    "INVALID_TASK",
    "task must be a non-empty string",
  );
  const system = obj["system"];
  invariant(system === undefined || typeof system === "string", "INVALID_TASK", "system must be a string");
  const complexity = obj["complexity"];
  invariant(
    complexity === undefined || complexity === "low" || complexity === "medium" || complexity === "high",
    "INVALID_TASK",
    'complexity must be "low", "medium", or "high"',
  );
  const latencyMode = obj["latencyMode"];
  invariant(
    latencyMode === undefined || latencyMode === "fast" || latencyMode === "deep",
    "INVALID_TASK",
    'latencyMode must be "fast" or "deep"',
  );
  return {
    input: taskText,
    ...(typeof system === "string" ? { system } : {}),
    ...(complexity !== undefined ? { complexity: complexity as Complexity } : {}),
    ...(latencyMode !== undefined ? { latencyMode: latencyMode as LatencyMode } : {}),
  };
}

/** The JSON Schema descriptor an MCP server or tool-calling API registers. */
export function describeOrchestrateTool(): {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
} {
  return {
    name: ORCHESTRATE_TOOL_NAME,
    description:
      "Orchestrate a fleet of registered agents to solve one task. The Regent picks the arrangement (which agents, the Thinker/Worker/Verifier roles, the topology, the budget), runs it, and returns the answer plus the auditable agent graph, the cost tally, and the provenance. Provide the task and optional hints; the agent pool is fixed by the host, not the caller.",
    inputSchema: {
      type: "object",
      required: ["task"],
      properties: {
        task: { type: "string" },
        system: { type: "string" },
        complexity: { type: "string", enum: ["low", "medium", "high"] },
        latencyMode: { type: "string", enum: ["fast", "deep"] },
      },
    },
  };
}

/** Bind an orchestrator instance into a framework-agnostic tool: descriptor plus a JSON-safe async handler. */
export function createOrchestrateTool(
  coryphaeus: Coryphaeus,
  runOptions: RunOptions = {},
): {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  handler: (input: unknown) => Promise<unknown>;
} {
  return {
    ...describeOrchestrateTool(),
    handler: async (input: unknown): Promise<unknown> => {
      const result: RunResult = await coryphaeus.run(parseOrchestrateInput(input), runOptions);
      return toJsonSafe(result);
    },
  };
}
