import { describe, expect, it } from "vitest";
import {
  agentClientFromChat,
  agentClientFromVercel,
  createOrchestrateTool,
  describeOrchestrateTool,
  ORCHESTRATE_TOOL_NAME,
  parseOrchestrateInput,
  toAdapterRequest,
  toJsonSafe,
} from "../src/adapter/index.js";
import { nodeId } from "../src/agent/index.js";
import { CoryphaeusError } from "../src/errors.js";
import { Coryphaeus } from "../src/orchestrator/index.js";
import type { AgentInvocation } from "../src/types.js";
import { pipelinePool, recordingClient, thinker1, worker1 } from "./helpers.js";

function invocation(): AgentInvocation {
  return {
    agent: worker1,
    role: "worker",
    task: "Do X",
    system: "sys",
    priorContributions: [{ node: nodeId("n0"), agent: thinker1.id, role: "thinker", content: "plan" }],
  };
}

describe("toAdapterRequest", () => {
  it("maps the invocation to a model, system, and message array", () => {
    const request = toAdapterRequest(invocation());
    expect(request.model).toBe("claude-work");
    expect(request.system).toBe("sys");
    expect(request.task).toBe("Do X");
    expect(request.messages).toEqual([
      { role: "assistant", content: "[thinker via think-1] plan" },
      { role: "user", content: "Do X" },
    ]);
  });
});

describe("agentClientFromChat", () => {
  it("maps usage and confidence and omits absent fields", async () => {
    const client = agentClientFromChat(async () => ({
      content: "answer",
      usage: { inputTokens: 12, outputTokens: 8, cachedTokens: 2 },
      confidence: 0.6,
    }));
    expect(await client.invoke(invocation())).toEqual({
      content: "answer",
      inputTokens: 12,
      outputTokens: 8,
      cachedTokens: 2,
      confidence: 0.6,
    });
    const bare = agentClientFromChat(async () => ({ content: "answer" }));
    expect(await bare.invoke(invocation())).toEqual({ content: "answer" });
  });
});

describe("agentClientFromVercel", () => {
  it("maps text and cachedInputTokens into the result", async () => {
    const client = agentClientFromVercel(async () => ({
      text: "vercel answer",
      usage: { inputTokens: 5, outputTokens: 3, cachedInputTokens: 1 },
    }));
    expect(await client.invoke(invocation())).toEqual({
      content: "vercel answer",
      inputTokens: 5,
      outputTokens: 3,
      cachedTokens: 1,
    });
  });
});

describe("toJsonSafe", () => {
  it("replaces non-finite numbers with null at every depth", () => {
    expect(toJsonSafe({ a: Number.NaN, b: [Number.POSITIVE_INFINITY, 1], c: "x" })).toEqual({
      a: null,
      b: [null, 1],
      c: "x",
    });
  });
});

describe("parseOrchestrateInput", () => {
  it("parses a full and a minimal input", () => {
    expect(
      parseOrchestrateInput({ task: "Solve", system: "s", complexity: "high", latencyMode: "fast" }),
    ).toEqual({
      input: "Solve",
      system: "s",
      complexity: "high",
      latencyMode: "fast",
    });
    expect(parseOrchestrateInput({ task: "Solve" })).toEqual({ input: "Solve" });
  });

  it("rejects malformed input", () => {
    expect(() => parseOrchestrateInput(null)).toThrow(CoryphaeusError);
    expect(() => parseOrchestrateInput({ task: "" })).toThrow(/non-empty/);
    expect(() => parseOrchestrateInput({ task: "ok", system: 1 })).toThrow(/system/);
    expect(() => parseOrchestrateInput({ task: "ok", complexity: "huge" })).toThrow(/complexity/);
    expect(() => parseOrchestrateInput({ task: "ok", latencyMode: "slow" })).toThrow(/latencyMode/);
  });
});

describe("orchestrate tool", () => {
  it("describes a stable tool name and schema", () => {
    const tool = describeOrchestrateTool();
    expect(tool.name).toBe(ORCHESTRATE_TOOL_NAME);
    expect(tool.inputSchema).toMatchObject({ required: ["task"] });
  });

  it("binds an orchestrator and returns a JSON-safe result", async () => {
    const coryphaeus = new Coryphaeus({ client: recordingClient().client, agents: pipelinePool });
    const tool = createOrchestrateTool(coryphaeus, { runId: "tool-run" });
    const result = (await tool.handler({ task: "Short." })) as { topology: string; run: string };
    expect(result.topology).toBe("single");
    expect(result.run).toBe("tool-run");
  });
});
