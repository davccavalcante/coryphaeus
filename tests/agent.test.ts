import { describe, expect, it } from "vitest";
import {
  AgentRegistry,
  agentId,
  costRank,
  createEchoClient,
  defineAgent,
  nodeId,
  qualityOf,
  runId,
} from "../src/agent/index.js";
import { CoryphaeusError } from "../src/errors.js";
import type { AgentInvocation } from "../src/types.js";
import { generalist, thinker1, worker1, worker2 } from "./helpers.js";

describe("branded identifiers", () => {
  it("brands non-empty strings and rejects empty ones", () => {
    expect(agentId("a")).toBe("a");
    expect(nodeId("n0")).toBe("n0");
    expect(runId("r0")).toBe("r0");
    expect(() => agentId("")).toThrow(CoryphaeusError);
    expect(() => nodeId("")).toThrow(CoryphaeusError);
    expect(() => runId("")).toThrow(CoryphaeusError);
  });
});

describe("defineAgent", () => {
  it("validates and freezes a descriptor", () => {
    const agent = defineAgent({ id: "x", provider: "p", model: "m", roles: ["worker"], quality: 0.9 });
    expect(Object.isFrozen(agent)).toBe(true);
    expect(agent.roles).toEqual(["worker"]);
  });

  it("rejects bad fields", () => {
    expect(() => defineAgent({ id: "x", provider: "", model: "m" })).toThrow(/provider/);
    expect(() => defineAgent({ id: "x", provider: "p", model: "" })).toThrow(/model/);
    expect(() => defineAgent({ id: "x", provider: "p", model: "m", roles: [] })).toThrow(/non-empty/);
    expect(() => defineAgent({ id: "x", provider: "p", model: "m", quality: 0 })).toThrow(/quality/);
    expect(() => defineAgent({ id: "x", provider: "p", model: "m", quality: 2 })).toThrow(/quality/);
    expect(() =>
      defineAgent({ id: "x", provider: "p", model: "m", cost: { inputPerMTok: -1, outputPerMTok: 1 } }),
    ).toThrow(/inputPerMTok/);
    expect(() =>
      defineAgent({ id: "x", provider: "p", model: "m", cost: { inputPerMTok: 1, outputPerMTok: -1 } }),
    ).toThrow(/outputPerMTok/);
  });
});

describe("agent metrics", () => {
  it("defaults quality to 0.5 and ranks cost by input plus output rate", () => {
    expect(qualityOf(generalist)).toBe(0.5);
    expect(qualityOf(worker1)).toBe(0.8);
    expect(costRank(generalist)).toBe(0);
    expect(costRank(worker1)).toBe(18);
    expect(costRank(worker2)).toBe(2);
  });
});

describe("AgentRegistry", () => {
  it("registers, looks up, lists, and removes agents", () => {
    const registry = new AgentRegistry([thinker1, worker1]);
    expect(registry.size).toBe(2);
    expect(registry.has(thinker1.id)).toBe(true);
    expect(registry.get(worker1.id)).toBe(worker1);
    expect(registry.list().map((a) => a.id)).toEqual(["think-1", "work-1"]);
    expect(registry.playing("worker").map((a) => a.id)).toEqual(["work-1"]);
    expect(registry.remove(thinker1.id)).toBe(true);
    expect(registry.remove(thinker1.id)).toBe(false);
    expect(() => registry.get(thinker1.id)).toThrow(/no agent registered/);
  });
});

describe("createEchoClient", () => {
  function invocation(overrides: Partial<AgentInvocation> = {}): AgentInvocation {
    return {
      agent: worker1,
      role: "worker",
      task: "Do the thing.\nMore detail.",
      system: "system text",
      priorContributions: [],
      ...overrides,
    };
  }

  it("returns deterministic content, estimated tokens, and an optional confidence", async () => {
    const client = createEchoClient({ confidence: 0.42 });
    const result = await client.invoke(invocation());
    expect(result.content).toBe("[worker via work-1] Do the thing.");
    expect(result.inputTokens).toBeGreaterThan(0);
    expect(result.outputTokens).toBeGreaterThan(0);
    expect(result.confidence).toBe(0.42);
  });

  it("notes prior steps and supports a confidence function and a fixed output size", async () => {
    const client = createEchoClient({
      confidence: (inv) => (inv.role === "verifier" ? 0.9 : 0.1),
      outputTokens: 7,
    });
    const result = await client.invoke(
      invocation({
        role: "verifier",
        priorContributions: [{ node: nodeId("n0"), agent: worker1.id, role: "worker", content: "draft" }],
      }),
    );
    expect(result.content).toContain("(building on 1 prior step)");
    expect(result.confidence).toBe(0.9);
    expect(result.outputTokens).toBe(7);
  });

  it("omits confidence when none is configured", async () => {
    const result = await createEchoClient().invoke(invocation());
    expect(result.confidence).toBeUndefined();
  });
});
