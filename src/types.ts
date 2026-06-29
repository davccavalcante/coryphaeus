// The shared vocabulary of Coryphaeus. Branded identifiers keep an AgentId from being confused with a RunId or a
// NodeId at the type level while remaining plain strings at runtime. The injectable AgentClient is the seam that
// keeps the core provider-agnostic, node-free, and testable offline: the orchestration logic lives here, the real
// model call lives in the developer's client (or a future @takk/caduceus), and tests pass a deterministic mock.

declare const agentBrand: unique symbol;
declare const runBrand: unique symbol;
declare const nodeBrand: unique symbol;

/** A branded agent (a registered model treated as a black box) identifier. */
export type AgentId = string & { readonly [agentBrand]: "AgentId" };
/** A branded orchestration-run identifier. */
export type RunId = string & { readonly [runBrand]: "RunId" };
/** A branded agent-graph node identifier. */
export type NodeId = string & { readonly [nodeBrand]: "NodeId" };

/** The role an agent plays in an arrangement, the opposite of Fugu hiding it. */
export type Role = "thinker" | "worker" | "verifier";

/** The coordination topology the regent picks for a task. */
export type TopologyKind = "single" | "pipeline" | "parallel" | "cascade";

/** A coarse difficulty hint that steers the regent. */
export type Complexity = "low" | "medium" | "high";

/** Fast favours a single worker and low latency; deep favours multi-agent collaboration. */
export type LatencyMode = "fast" | "deep";

/** Per-million-token costs in USD, used for forecasting and budget enforcement. */
export interface CostProfile {
  readonly inputPerMTok: number;
  readonly outputPerMTok: number;
  /** Cost of a cached input token, defaults to `inputPerMTok` when omitted. */
  readonly cachedPerMTok?: number;
}

/** A registered agent: a model from any provider, treated as a black box. */
export interface AgentDescriptor {
  readonly id: AgentId;
  readonly provider: string;
  readonly model: string;
  /** The roles this agent is allowed to play; if omitted, any role. */
  readonly roles?: readonly Role[];
  /** The token cost model; required for budgeting and forecasting. */
  readonly cost?: CostProfile;
  /** A relative quality weight in (0, 1], used by quality-first arrangements. Default 0.5. */
  readonly quality?: number;
}

/** The task the orchestrator is asked to solve. */
export interface Task {
  readonly input: string;
  /** An optional system instruction prepended to every agent. */
  readonly system?: string;
  /** A difficulty hint; if omitted the regent estimates it from the input. */
  readonly complexity?: Complexity;
  /** Latency preference; defaults to "deep". */
  readonly latencyMode?: LatencyMode;
}

/** What an upstream agent contributed, passed as context to a downstream agent. */
export interface AgentContribution {
  readonly node: NodeId;
  readonly agent: AgentId;
  readonly role: Role;
  readonly content: string;
}

/** A single invocation handed to the {@link AgentClient}. */
export interface AgentInvocation {
  readonly agent: AgentDescriptor;
  readonly role: Role;
  /** The task text this agent should act on. */
  readonly task: string;
  /** The system instruction, the task's plus the role scaffold. */
  readonly system: string;
  /** Outputs from earlier steps the topology has decided this agent should see. */
  readonly priorContributions: readonly AgentContribution[];
}

/** The result the {@link AgentClient} returns for one invocation. */
export interface AgentResult {
  readonly content: string;
  readonly inputTokens?: number;
  readonly outputTokens?: number;
  readonly cachedTokens?: number;
  /**
   * An optional self-reported confidence in [0, 1]. A cascade topology stops escalating once a step reports
   * confidence at or above its threshold, so a provider that returns logprobs or a verifier that scores its own
   * answer can drive cost-aware escalation. When omitted, a step is treated as fully confident (no escalation).
   */
  readonly confidence?: number;
}

/**
 * The injectable model caller. The orchestrator never speaks a provider's API directly; it hands an invocation to
 * this client and gets a result back, so the same orchestration logic runs against OpenAI, Anthropic, Gemini, a
 * local model, or a deterministic test mock.
 */
export interface AgentClient {
  invoke(invocation: AgentInvocation): Promise<AgentResult>;
}

/** One step of the regent's plan: an agent cast in a role. */
export interface ArrangementStep {
  readonly agent: AgentId;
  readonly role: Role;
}

/** The regent's plan for a task: a topology, the cast steps, an optional budget, and the rationale. */
export interface Arrangement {
  readonly topology: TopologyKind;
  readonly steps: readonly ArrangementStep[];
  /** The hard USD ceiling the regent allotted to this task, if any. */
  readonly budgetUsd?: number;
  /** Plain-language reason for this arrangement, exposed for transparency. */
  readonly rationale: string;
}

/** One node of the auditable agent graph: a single agent invocation and its measured cost. */
export interface GraphNode {
  readonly id: NodeId;
  readonly agent: AgentId;
  readonly role: Role;
  readonly model: string;
  readonly input: string;
  readonly output: string;
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly cachedTokens: number;
  readonly costUsd: number;
}

/** A directed data-flow edge between two graph nodes. */
export interface GraphEdge {
  readonly from: NodeId;
  readonly to: NodeId;
}

/** A tokens-and-cost tally. */
export interface CostTally {
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly cachedTokens: number;
  readonly costUsd: number;
}

/** Which node produced the final answer and the chain that led to it. */
export interface Provenance {
  readonly finalNode: NodeId;
  readonly contributors: readonly NodeId[];
}

/** The full result of an orchestration run: the answer plus the auditable graph and accounting. */
export interface RunResult {
  readonly run: RunId;
  readonly output: string;
  readonly topology: TopologyKind;
  readonly arrangement: Arrangement;
  readonly nodes: readonly GraphNode[];
  readonly edges: readonly GraphEdge[];
  readonly cost: CostTally;
  readonly provenance: Provenance;
}
