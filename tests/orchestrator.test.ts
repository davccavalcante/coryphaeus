import { describe, expect, it } from "vitest";
import { AuditChain, verifyChain } from "../src/audit/index.js";
import { Coryphaeus } from "../src/orchestrator/index.js";
import type { Task } from "../src/types.js";
import { fanoutPool, pipelinePool, recordingClient, thinker1, worker1 } from "./helpers.js";

const medium: Task = { input: "x".repeat(300) };
const hard: Task = { input: "x".repeat(900) };

describe("Coryphaeus construction and pool", () => {
  it("requires a client and validates the cascade threshold", () => {
    // @ts-expect-error testing a missing client at runtime
    expect(() => new Coryphaeus({})).toThrow(/client/);
    expect(() => new Coryphaeus({ client: recordingClient().client, cascadeThreshold: 2 })).toThrow(
      /cascadeThreshold/,
    );
  });

  it("registers and removes agents", () => {
    const coryphaeus = new Coryphaeus({ client: recordingClient().client });
    coryphaeus.register(worker1).registerAll([thinker1]);
    expect(coryphaeus.agents().map((a) => a.id)).toEqual(["work-1", "think-1"]);
    expect(coryphaeus.unregister(worker1.id)).toBe(true);
    expect(coryphaeus.agents()).toHaveLength(1);
  });
});

describe("Coryphaeus.plan and forecast", () => {
  it("plans an arrangement and forecasts a positive cost per step", () => {
    const coryphaeus = new Coryphaeus({ client: recordingClient().client, agents: pipelinePool });
    const forecast = coryphaeus.forecast(medium);
    expect(forecast.arrangement.topology).toBe("pipeline");
    expect(forecast.perStep).toHaveLength(3);
    expect(forecast.estimatedCostUsd).toBeGreaterThan(0);
    expect(forecast.perStep.every((step) => step.estimatedCostUsd > 0)).toBe(true);
  });
});

describe("Coryphaeus.run topologies", () => {
  it("runs a single worker and exposes the auditable graph", async () => {
    const { client, calls } = recordingClient();
    const coryphaeus = new Coryphaeus({ client, agents: pipelinePool });
    const result = await coryphaeus.run({ input: "Short." }, { runId: "r-single" });
    expect(result.run).toBe("r-single");
    expect(result.topology).toBe("single");
    expect(result.nodes).toHaveLength(1);
    expect(result.edges).toHaveLength(0);
    expect(result.output).toBe("worker|work-1|Short.");
    expect(result.provenance).toEqual({ finalNode: "n0", contributors: ["n0"] });
    expect(result.cost.costUsd).toBeGreaterThan(0);
    expect(calls).toHaveLength(1);
  });

  it("runs a pipeline, threading prior contributions forward", async () => {
    const { client, calls } = recordingClient();
    const coryphaeus = new Coryphaeus({ client, agents: pipelinePool });
    const result = await coryphaeus.run(medium);
    expect(result.topology).toBe("pipeline");
    expect(result.nodes.map((n) => n.role)).toEqual(["thinker", "worker", "verifier"]);
    expect(result.edges).toEqual([
      { from: "n0", to: "n1" },
      { from: "n1", to: "n2" },
    ]);
    expect(result.provenance.contributors).toEqual(["n0", "n1", "n2"]);
    expect(calls[0]?.priorContributions).toHaveLength(0);
    expect(calls[1]?.priorContributions).toHaveLength(1);
    expect(calls[2]?.priorContributions).toHaveLength(2);
  });

  it("runs a parallel debate ending in a synthesizer", async () => {
    const { client, calls } = recordingClient();
    const coryphaeus = new Coryphaeus({ client, agents: fanoutPool });
    const result = await coryphaeus.run(hard);
    expect(result.topology).toBe("parallel");
    expect(result.nodes).toHaveLength(4);
    expect(result.edges).toEqual([
      { from: "n0", to: "n3" },
      { from: "n1", to: "n3" },
      { from: "n2", to: "n3" },
    ]);
    expect(result.provenance.finalNode).toBe("n3");
    expect(result.provenance.contributors).toEqual(["n0", "n1", "n2", "n3"]);
    expect(calls[3]?.role).toBe("verifier");
    expect(calls[3]?.priorContributions).toHaveLength(3);
  });

  it("escalates a cascade only until a tier is confident enough", async () => {
    const { client } = recordingClient({ confidence: { "work-2": 0.3, "work-1": 0.9, "work-3": 0.9 } });
    const coryphaeus = new Coryphaeus({ client, agents: fanoutPool, cascadeThreshold: 0.7 });
    const result = await coryphaeus.run({ ...hard, latencyMode: "fast" });
    expect(result.topology).toBe("cascade");
    expect(result.nodes).toHaveLength(2);
    expect(result.nodes.map((n) => n.agent)).toEqual(["work-2", "work-1"]);
    expect(result.edges).toEqual([{ from: "n0", to: "n1" }]);
    expect(result.output).toBe("worker|work-1|" + hard.input);
  });

  it("stops a cascade at the first tier when it is already confident", async () => {
    const { client } = recordingClient({ confidence: { "work-2": 1 } });
    const coryphaeus = new Coryphaeus({ client, agents: fanoutPool });
    const result = await coryphaeus.run({ ...hard, latencyMode: "fast" });
    expect(result.nodes).toHaveLength(1);
    expect(result.nodes[0]?.agent).toBe("work-2");
  });
});

describe("Coryphaeus.run governance", () => {
  it("enforces a budget ceiling before dispatching", async () => {
    const coryphaeus = new Coryphaeus({ client: recordingClient().client, agents: pipelinePool });
    await expect(coryphaeus.run({ input: "Short." }, { budgetUsd: 1e-9 })).rejects.toMatchObject({
      code: "BUDGET_EXCEEDED",
    });
  });

  it("seals a run into an audit chain", async () => {
    const coryphaeus = new Coryphaeus({ client: recordingClient().client, agents: pipelinePool });
    const chain = new AuditChain();
    await coryphaeus.run(medium, { chain, timestamp: "2026-06-29T12:00:00Z" });
    expect(chain.length).toBe(1);
    expect(await verifyChain(chain.toArray())).toEqual({ valid: true });
  });
});

describe("Coryphaeus snapshot", () => {
  it("round-trips through a snapshot", async () => {
    const original = new Coryphaeus({
      client: recordingClient().client,
      agents: pipelinePool,
      defaultBudgetUsd: 5,
    });
    const snapshot = original.snapshot();
    expect(snapshot.agents).toHaveLength(3);
    expect(snapshot.defaultBudgetUsd).toBe(5);
    const restored = Coryphaeus.fromSnapshot(snapshot, { client: recordingClient().client });
    const result = await restored.run({ input: "Short." });
    expect(result.topology).toBe("single");
  });
});
