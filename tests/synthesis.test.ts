import { describe, expect, it } from "vitest";
import { CoryphaeusError } from "../src/errors.js";
import { composeSynthesisSystem, governedSynthesis, SYNTHESIS_SCAFFOLD } from "../src/synthesis/index.js";
import type { AgentContribution, AgentId, NodeId, Task } from "../src/types.js";

function contribution(agent: string, content: string): AgentContribution {
  return { node: "n0" as NodeId, agent: agent as AgentId, role: "worker", content };
}

describe("composeSynthesisSystem", () => {
  it("uses the default scaffold and appends the task system", () => {
    expect(composeSynthesisSystem()).toBe(SYNTHESIS_SCAFFOLD);
    expect(composeSynthesisSystem("Domain rules.")).toBe(`${SYNTHESIS_SCAFFOLD}\n\nDomain rules.`);
  });

  it("honors an override scaffold", () => {
    expect(composeSynthesisSystem(undefined, "Merge briefly.")).toBe("Merge briefly.");
  });
});

describe("governedSynthesis", () => {
  const task: Task = { input: "Pick the best plan." };

  it("lays out every contribution with role and agent attribution", () => {
    const text = governedSynthesis(task, [
      contribution("work-1", "plan A"),
      contribution("work-2", "plan B"),
    ]);
    expect(text).toContain("Synthesis for task: Pick the best plan.");
    expect(text).toContain("1. Worker (work-1): plan A");
    expect(text).toContain("2. Worker (work-2): plan B");
  });

  it("requires at least one contribution", () => {
    expect(() => governedSynthesis(task, [])).toThrow(CoryphaeusError);
  });
});
