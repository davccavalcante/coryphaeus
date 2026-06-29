import { describe, expect, it } from "vitest";
import { CoryphaeusError } from "../src/errors.js";
import { createRegent, estimateComplexity, HeuristicRegent } from "../src/regent/index.js";
import type { Task } from "../src/types.js";
import { fanoutPool, generalist, pipelinePool, thinker1, verifier1, worker1, worker2 } from "./helpers.js";

const medium: Task = { input: "x".repeat(300) };
const hard: Task = { input: "x".repeat(900) };

describe("estimateComplexity", () => {
  it("maps input length to a complexity band", () => {
    expect(estimateComplexity("x".repeat(199))).toBe("low");
    expect(estimateComplexity("x".repeat(200))).toBe("medium");
    expect(estimateComplexity("x".repeat(800))).toBe("high");
  });
});

describe("HeuristicRegent topology selection", () => {
  const regent = new HeuristicRegent();

  it("picks a single worker for a low-complexity task", () => {
    const arrangement = regent.decide({ input: "Short ask." }, pipelinePool);
    expect(arrangement.topology).toBe("single");
    expect(arrangement.steps).toEqual([{ agent: "work-1", role: "worker" }]);
  });

  it("picks a pipeline for a medium-complexity task", () => {
    const arrangement = regent.decide(medium, pipelinePool);
    expect(arrangement.topology).toBe("pipeline");
    expect(arrangement.steps).toEqual([
      { agent: "think-1", role: "thinker" },
      { agent: "work-1", role: "worker" },
      { agent: "verify-1", role: "verifier" },
    ]);
  });

  it("picks a parallel debate for a hard task in deep mode", () => {
    const arrangement = regent.decide(hard, fanoutPool);
    expect(arrangement.topology).toBe("parallel");
    expect(arrangement.steps.map((s) => s.agent)).toEqual(["work-1", "work-2", "work-3", "verify-1"]);
    expect(arrangement.steps[arrangement.steps.length - 1]?.role).toBe("verifier");
  });

  it("picks a cascade for a hard task in fast mode, cheapest first", () => {
    const arrangement = regent.decide({ ...hard, latencyMode: "fast" }, fanoutPool);
    expect(arrangement.topology).toBe("cascade");
    expect(arrangement.steps.map((s) => s.agent)).toEqual(["work-2", "work-1", "work-3"]);
  });

  it("uses a single worker for a fast low-complexity task", () => {
    const arrangement = regent.decide({ input: "Quick.", latencyMode: "fast" }, fanoutPool);
    expect(arrangement.topology).toBe("single");
  });
});

describe("HeuristicRegent role assignment edge cases", () => {
  it("reuses the only agent across pipeline roles when forced", () => {
    const regent = new HeuristicRegent({ forceTopology: "pipeline" });
    const arrangement = regent.decide({ input: "Hi." }, [generalist]);
    expect(arrangement.steps).toEqual([
      { agent: "gen-1", role: "thinker" },
      { agent: "gen-1", role: "worker" },
      { agent: "gen-1", role: "verifier" },
    ]);
  });

  it("lets the top worker synthesize when no verifier-capable agent exists", () => {
    const regent = new HeuristicRegent({ forceTopology: "parallel" });
    const arrangement = regent.decide(hard, [worker1, worker2]);
    expect(arrangement.steps).toEqual([
      { agent: "work-1", role: "worker" },
      { agent: "work-2", role: "worker" },
      { agent: "work-1", role: "worker" },
    ]);
  });

  it("stamps the default budget and explains the choice", () => {
    const regent = createRegent({ defaultBudgetUsd: 2 });
    const arrangement = regent.decide(medium, pipelinePool);
    expect(arrangement.budgetUsd).toBe(2);
    expect(arrangement.rationale).toMatch(/Pipeline/);
  });
});

describe("HeuristicRegent guards", () => {
  it("rejects an empty task and an empty pool", () => {
    expect(() => new HeuristicRegent().decide({ input: "   " }, pipelinePool)).toThrow(/non-empty/);
    expect(() => new HeuristicRegent().decide({ input: "ok" }, [])).toThrow(/pool is empty/);
  });

  it("rejects fan-out topologies without enough workers", () => {
    expect(() =>
      new HeuristicRegent({ forceTopology: "parallel" }).decide({ input: "ok" }, [thinker1, verifier1]),
    ).toThrow(CoryphaeusError);
    expect(() =>
      new HeuristicRegent({ forceTopology: "cascade" }).decide({ input: "ok" }, [worker1]),
    ).toThrow(/at least two worker/);
  });

  it("rejects a pool with no worker-capable agent", () => {
    expect(() => new HeuristicRegent().decide({ input: "ok" }, [thinker1, verifier1])).toThrow(/worker role/);
  });

  it("validates its options", () => {
    expect(() => new HeuristicRegent({ maxParallelWorkers: 1 })).toThrow(/maxParallelWorkers/);
    expect(() => new HeuristicRegent({ maxCascadeTiers: 1 })).toThrow(/maxCascadeTiers/);
    expect(() => new HeuristicRegent({ defaultBudgetUsd: -1 })).toThrow(/defaultBudgetUsd/);
  });
});
