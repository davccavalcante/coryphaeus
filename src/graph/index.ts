// The auditable agent graph. Every agent invocation becomes a node carrying its role, model, input, output, and
// measured cost; every data dependency becomes a directed edge. This is the artefact that answers the loudest
// Fugu criticism, that its routing is a black box: here the whole arrangement is inspectable and renders to
// JSON, Graphviz DOT, or Mermaid. Provenance, which agent contributed to the final answer, is read off the edges.

import { invariant } from "../errors.js";
import type { GraphEdge, GraphNode, NodeId, Provenance } from "../types.js";

/** A plain, serializable view of the graph. */
export interface GraphView {
  readonly nodes: readonly GraphNode[];
  readonly edges: readonly GraphEdge[];
}

/** An accumulating builder for the agent graph. It mints sequential node ids and records nodes and edges. */
export class AgentGraph {
  private readonly nodeList: GraphNode[] = [];
  private readonly edgeList: GraphEdge[] = [];
  private counter = 0;

  /** Mint the next sequential node id (`n0`, `n1`, ...). */
  mintId(): NodeId {
    const id = `n${this.counter}` as NodeId;
    this.counter += 1;
    return id;
  }

  /** Record a node. */
  addNode(node: GraphNode): GraphNode {
    this.nodeList.push(node);
    return node;
  }

  /** Record a directed data-flow edge from one node to another. */
  addEdge(from: NodeId, to: NodeId): void {
    this.edgeList.push({ from, to });
  }

  /** The recorded nodes, in creation order. */
  nodes(): readonly GraphNode[] {
    return [...this.nodeList];
  }

  /** The recorded edges, in creation order. */
  edges(): readonly GraphEdge[] {
    return [...this.edgeList];
  }

  /** A serializable view of the graph. */
  toJSON(): GraphView {
    return { nodes: this.nodes(), edges: this.edges() };
  }
}

function escapeDot(text: string): string {
  return text.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\n/g, "\\n");
}

function truncate(text: string, max = 48): string {
  const oneLine = text.replace(/\s+/g, " ").trim();
  return oneLine.length > max ? `${oneLine.slice(0, max - 3)}...` : oneLine;
}

/** Render a graph to Graphviz DOT. Each node is labelled with its role, model, and a truncated output. */
export function renderDot(view: GraphView): string {
  const lines: string[] = [
    "digraph coryphaeus {",
    "  rankdir=LR;",
    '  node [shape=box, fontname="sans-serif"];',
  ];
  for (const node of view.nodes) {
    const label = `${node.role} | ${escapeDot(node.model)}\\n${escapeDot(truncate(node.output))}`;
    lines.push(`  "${node.id}" [label="${label}"];`);
  }
  for (const edge of view.edges) {
    lines.push(`  "${edge.from}" -> "${edge.to}";`);
  }
  lines.push("}");
  return lines.join("\n");
}

/** Render a graph to a Mermaid flowchart. */
export function renderMermaid(view: GraphView): string {
  const lines: string[] = ["flowchart LR"];
  for (const node of view.nodes) {
    const label = `${node.role}: ${node.model}`.replace(/"/g, "'");
    lines.push(`  ${node.id}["${label}"]`);
  }
  for (const edge of view.edges) {
    lines.push(`  ${edge.from} --> ${edge.to}`);
  }
  return lines.join("\n");
}

/**
 * Compute provenance for a final node: itself plus every node that reaches it through the edges, in graph order.
 * A reverse traversal from the final node over the directed edges yields exactly the agents that contributed.
 */
export function provenanceOf(view: GraphView, finalNode: NodeId): Provenance {
  invariant(
    view.nodes.some((node) => node.id === finalNode),
    "INVALID_STATE",
    `final node ${finalNode} is not in the graph`,
  );
  const predecessors = new Map<NodeId, NodeId[]>();
  for (const edge of view.edges) {
    const list = predecessors.get(edge.to) ?? [];
    list.push(edge.from);
    predecessors.set(edge.to, list);
  }
  const reached = new Set<NodeId>([finalNode]);
  const stack: NodeId[] = [finalNode];
  while (stack.length > 0) {
    const current = stack.pop() as NodeId;
    for (const previous of predecessors.get(current) ?? []) {
      if (!reached.has(previous)) {
        reached.add(previous);
        stack.push(previous);
      }
    }
  }
  const contributors = view.nodes.filter((node) => reached.has(node.id)).map((node) => node.id);
  return { finalNode, contributors };
}
