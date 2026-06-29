import { describe, expect, it } from "vitest";
import { CoryphaeusError } from "../src/errors.js";
import { AgentGraph, provenanceOf, renderDot, renderMermaid } from "../src/graph/index.js";
import type { AgentId, GraphNode, NodeId } from "../src/types.js";

function node(id: string, output = "out"): GraphNode {
  return {
    id: id as NodeId,
    agent: "work-1" as AgentId,
    role: "worker",
    model: "claude-work",
    input: "in",
    output,
    inputTokens: 10,
    outputTokens: 5,
    cachedTokens: 0,
    costUsd: 0.01,
  };
}

describe("AgentGraph", () => {
  it("mints sequential ids and records nodes and edges", () => {
    const graph = new AgentGraph();
    const a = graph.mintId();
    const b = graph.mintId();
    expect([a, b]).toEqual(["n0", "n1"]);
    graph.addNode(node(a));
    graph.addNode(node(b));
    graph.addEdge(a, b);
    const view = graph.toJSON();
    expect(view.nodes).toHaveLength(2);
    expect(view.edges).toEqual([{ from: "n0", to: "n1" }]);
  });
});

describe("rendering", () => {
  const view = {
    nodes: [node("n0", 'a "quoted"\nanswer'), node("n1")],
    edges: [{ from: "n0" as NodeId, to: "n1" as NodeId }],
  };

  it("renders DOT with escaped labels and edges", () => {
    const dot = renderDot(view);
    expect(dot).toContain("digraph coryphaeus");
    expect(dot).toContain('"n0" -> "n1";');
    expect(dot).toContain('\\"quoted\\"');
  });

  it("renders a Mermaid flowchart", () => {
    const mermaid = renderMermaid(view);
    expect(mermaid.startsWith("flowchart LR")).toBe(true);
    expect(mermaid).toContain("n0 --> n1");
    expect(mermaid).toContain('n0["worker: claude-work"]');
  });
});

describe("provenanceOf", () => {
  it("returns just the final node for a single-node graph", () => {
    const view = { nodes: [node("n0")], edges: [] };
    expect(provenanceOf(view, "n0" as NodeId)).toEqual({ finalNode: "n0", contributors: ["n0"] });
  });

  it("collects every ancestor of the final node through the edges", () => {
    const view = {
      nodes: [node("n0"), node("n1"), node("n2"), node("n3")],
      edges: [
        { from: "n0" as NodeId, to: "n2" as NodeId },
        { from: "n1" as NodeId, to: "n2" as NodeId },
        { from: "n2" as NodeId, to: "n3" as NodeId },
      ],
    };
    expect(provenanceOf(view, "n3" as NodeId).contributors).toEqual(["n0", "n1", "n2", "n3"]);
  });

  it("throws when the final node is not in the graph", () => {
    expect(() => provenanceOf({ nodes: [node("n0")], edges: [] }, "n9" as NodeId)).toThrow(CoryphaeusError);
  });
});
