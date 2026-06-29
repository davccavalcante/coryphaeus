// The agent pool. An agent is any model from any provider, treated as a black box, described by an id, a
// provider, a model, the roles it may play, and a cost profile. Coryphaeus never speaks a provider API here; it
// holds descriptors and a registry, mints the branded identifiers used across the graph, and ships a
// deterministic in-memory client so the CLI, the tests, and the examples run end to end with no network.

import { estimateTokens } from "../budget/index.js";
import { CoryphaeusError, invariant } from "../errors.js";
import { canPlay } from "../roles/index.js";
import type {
  AgentClient,
  AgentDescriptor,
  AgentId,
  AgentInvocation,
  AgentResult,
  NodeId,
  Role,
  RunId,
} from "../types.js";

/** Brand a string as an {@link AgentId}. */
export function agentId(value: string): AgentId {
  invariant(value.length > 0, "INVALID_AGENT", "agent id must be a non-empty string");
  return value as AgentId;
}

/** Brand a string as a {@link NodeId}. */
export function nodeId(value: string): NodeId {
  invariant(value.length > 0, "INVALID_STATE", "node id must be a non-empty string");
  return value as NodeId;
}

/** Brand a string as a {@link RunId}. */
export function runId(value: string): RunId {
  invariant(value.length > 0, "INVALID_STATE", "run id must be a non-empty string");
  return value as RunId;
}

/** Validate and freeze an agent descriptor, branding its id. */
export function defineAgent(input: {
  id: string;
  provider: string;
  model: string;
  roles?: readonly Role[];
  cost?: AgentDescriptor["cost"];
  quality?: number;
}): AgentDescriptor {
  invariant(input.provider.length > 0, "INVALID_AGENT", "agent provider must be a non-empty string");
  invariant(input.model.length > 0, "INVALID_AGENT", "agent model must be a non-empty string");
  if (input.roles !== undefined) {
    invariant(input.roles.length > 0, "INVALID_AGENT", "agent roles, when given, must be non-empty");
    for (const role of input.roles) {
      invariant(
        role === "thinker" || role === "worker" || role === "verifier",
        "INVALID_ROLE",
        `unknown role ${String(role)}`,
      );
    }
  }
  if (input.quality !== undefined) {
    invariant(
      Number.isFinite(input.quality) && input.quality > 0 && input.quality <= 1,
      "INVALID_AGENT",
      "agent quality must be in (0, 1]",
    );
  }
  if (input.cost !== undefined) {
    const { inputPerMTok, outputPerMTok, cachedPerMTok } = input.cost;
    invariant(
      Number.isFinite(inputPerMTok) && inputPerMTok >= 0,
      "INVALID_AGENT",
      "cost.inputPerMTok must be non-negative",
    );
    invariant(
      Number.isFinite(outputPerMTok) && outputPerMTok >= 0,
      "INVALID_AGENT",
      "cost.outputPerMTok must be non-negative",
    );
    invariant(
      cachedPerMTok === undefined || (Number.isFinite(cachedPerMTok) && cachedPerMTok >= 0),
      "INVALID_AGENT",
      "cost.cachedPerMTok must be non-negative",
    );
  }
  const descriptor: AgentDescriptor = {
    id: agentId(input.id),
    provider: input.provider,
    model: input.model,
    ...(input.roles !== undefined ? { roles: [...input.roles] } : {}),
    ...(input.cost !== undefined ? { cost: { ...input.cost } } : {}),
    ...(input.quality !== undefined ? { quality: input.quality } : {}),
  };
  return Object.freeze(descriptor);
}

/** The relative quality weight of an agent, defaulting to 0.5 when undeclared. */
export function qualityOf(agent: AgentDescriptor): number {
  return agent.quality ?? 0.5;
}

/** A scalar cost rank for an agent (input plus output per-million rate), used to order cheap-first cascades. */
export function costRank(agent: AgentDescriptor): number {
  if (agent.cost === undefined) {
    return 0;
  }
  return agent.cost.inputPerMTok + agent.cost.outputPerMTok;
}

/** A mutable pool of agents keyed by id. */
export class AgentRegistry {
  private readonly byId = new Map<AgentId, AgentDescriptor>();

  constructor(agents: readonly AgentDescriptor[] = []) {
    for (const agent of agents) {
      this.register(agent);
    }
  }

  /** Add or replace an agent. */
  register(agent: AgentDescriptor): this {
    this.byId.set(agent.id, agent);
    return this;
  }

  /** Remove an agent by id, returning whether it existed. */
  remove(id: AgentId): boolean {
    return this.byId.delete(id);
  }

  /** Whether an agent is registered. */
  has(id: AgentId): boolean {
    return this.byId.has(id);
  }

  /** Look up an agent, throwing INVALID_AGENT when absent. */
  get(id: AgentId): AgentDescriptor {
    const agent = this.byId.get(id);
    if (agent === undefined) {
      throw new CoryphaeusError("INVALID_AGENT", `no agent registered with id ${id}`);
    }
    return agent;
  }

  /** Number of registered agents. */
  get size(): number {
    return this.byId.size;
  }

  /** All registered agents, in insertion order. */
  list(): readonly AgentDescriptor[] {
    return [...this.byId.values()];
  }

  /** All registered agents that may play a role. */
  playing(role: Role): readonly AgentDescriptor[] {
    return this.list().filter((agent) => canPlay(agent, role));
  }
}

/** Options for {@link createEchoClient}. */
export interface EchoClientOptions {
  /** The confidence each result reports, fixed or computed per invocation. Default 1. */
  readonly confidence?: number | ((invocation: AgentInvocation) => number);
  /** The output tokens each result reports. Default: estimated from the produced content. */
  readonly outputTokens?: number;
}

function firstLine(text: string): string {
  const line = text.split(/\r?\n/, 1)[0] ?? "";
  return line.length > 160 ? `${line.slice(0, 157)}...` : line;
}

/**
 * A deterministic, offline {@link AgentClient}. It echoes the role and agent into a short answer and reports
 * token counts estimated from the text, so an orchestration runs end to end with no provider and no network.
 * It is the client behind the CLI `--mock` flag and the deterministic test fixtures; real deployments inject a
 * client backed by a provider (or a future transport such as @takk/caduceus).
 */
export function createEchoClient(options: EchoClientOptions = {}): AgentClient {
  return {
    invoke(invocation: AgentInvocation): Promise<AgentResult> {
      const priorCount = invocation.priorContributions.length;
      const priorNote =
        priorCount > 0 ? ` (building on ${priorCount} prior step${priorCount > 1 ? "s" : ""})` : "";
      const content = `[${invocation.role} via ${invocation.agent.id}] ${firstLine(invocation.task)}${priorNote}`;
      const inputText =
        invocation.system + invocation.task + invocation.priorContributions.map((c) => c.content).join("");
      const inputTokens = estimateTokens(inputText, { expectedOutputTokens: 0 }).inputTokens;
      const outputTokens =
        options.outputTokens ?? estimateTokens(content, { expectedOutputTokens: 0 }).inputTokens;
      const confidence =
        typeof options.confidence === "function" ? options.confidence(invocation) : options.confidence;
      return Promise.resolve({
        content,
        inputTokens,
        outputTokens,
        cachedTokens: 0,
        ...(confidence !== undefined ? { confidence } : {}),
      });
    },
  };
}
