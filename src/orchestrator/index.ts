// The Coryphaeus facade, the conductor that stands before the chorus. It holds the agent pool, asks the Regent
// for an arrangement, runs the chosen topology through the injected client, and returns a RunResult: the final
// answer plus the full auditable graph, the cost tally, and the provenance of the answer. Everything the closed
// Fugu hides, the routing, the roles, the per-step cost, the reasoning, is a first-class field of the result.

import { AgentRegistry, runId as brandRunId } from "../agent/index.js";
import type { AuditChain, AuditEntry } from "../audit/index.js";
import { BudgetTracker, costOf, type EstimateOptions, emptyTally, estimateTokens } from "../budget/index.js";
import { invariant } from "../errors.js";
import { AgentGraph, provenanceOf } from "../graph/index.js";
import { createRegent, type RegentStrategy } from "../regent/index.js";
import { composeSystem } from "../roles/index.js";
import { composeSynthesisSystem } from "../synthesis/index.js";
import { type ExecutionContext, executeArrangement } from "../topology/index.js";
import type {
  AgentClient,
  AgentDescriptor,
  AgentId,
  Arrangement,
  CostTally,
  Role,
  RunResult,
  Task,
} from "../types.js";

const DEFAULT_CASCADE_THRESHOLD = 0.7;

/** Configuration for a {@link Coryphaeus} orchestrator. */
export interface CoryphaeusConfig {
  /** The injected model caller. The orchestrator never speaks a provider API directly. */
  readonly client: AgentClient;
  /** The initial agent pool. */
  readonly agents?: readonly AgentDescriptor[];
  /** The coordinator. Defaults to the heuristic regent. */
  readonly regent?: RegentStrategy;
  /** The confidence at or above which a cascade stops escalating. Default 0.7. */
  readonly cascadeThreshold?: number;
  /** A hard USD ceiling applied to every run unless overridden per run. */
  readonly defaultBudgetUsd?: number;
  /** Per-role system scaffold overrides. */
  readonly roleOverrides?: Partial<Record<Role, string>>;
  /** A synthesizer system scaffold override. */
  readonly synthesisOverride?: string;
  /** Token-estimation options for forecasting and untokenized results. */
  readonly estimateOptions?: EstimateOptions;
}

/** Per-run options. */
export interface RunOptions {
  /** A fixed run id; defaults to a random UUID. */
  readonly runId?: string;
  /** A USD ceiling for this run; overrides the arrangement budget and the config default. */
  readonly budgetUsd?: number;
  /** An audit chain to seal this run into. */
  readonly chain?: AuditChain;
  /** A timestamp recorded on the sealed audit entry. */
  readonly timestamp?: string;
}

/** A cost forecast for a planned arrangement, before any model is called. */
export interface ForecastResult {
  readonly arrangement: Arrangement;
  readonly estimatedCostUsd: number;
  readonly perStep: readonly {
    readonly agent: AgentId;
    readonly role: Role;
    readonly estimatedCostUsd: number;
  }[];
}

/** A serializable snapshot of an orchestrator's pool and scalar configuration. */
export interface CoryphaeusSnapshot {
  readonly agents: readonly AgentDescriptor[];
  readonly cascadeThreshold: number;
  readonly defaultBudgetUsd?: number;
}

function tallyOf(nodes: RunResult["nodes"]): CostTally {
  return nodes.reduce<CostTally>(
    (tally, node) => ({
      inputTokens: tally.inputTokens + node.inputTokens,
      outputTokens: tally.outputTokens + node.outputTokens,
      cachedTokens: tally.cachedTokens + node.cachedTokens,
      costUsd: tally.costUsd + node.costUsd,
    }),
    emptyTally(),
  );
}

/** The open multi-agent orchestrator. Construct it with a client and a pool, then plan, forecast, or run. */
export class Coryphaeus {
  private readonly registry: AgentRegistry;
  private readonly client: AgentClient;
  private readonly regent: RegentStrategy;
  private readonly cascadeThreshold: number;
  private readonly defaultBudgetUsd: number | undefined;
  private readonly roleOverrides: Partial<Record<Role, string>> | undefined;
  private readonly synthesisOverride: string | undefined;
  private readonly estimateOptions: EstimateOptions | undefined;

  constructor(config: CoryphaeusConfig) {
    invariant(
      typeof config.client?.invoke === "function",
      "INVALID_CONFIG",
      "a client with an invoke(invocation) method is required",
    );
    if (config.cascadeThreshold !== undefined) {
      invariant(
        config.cascadeThreshold >= 0 && config.cascadeThreshold <= 1,
        "INVALID_CONFIG",
        "cascadeThreshold must be in [0, 1]",
      );
    }
    this.client = config.client;
    this.registry = new AgentRegistry(config.agents ?? []);
    this.regent = config.regent ?? createRegent();
    this.cascadeThreshold = config.cascadeThreshold ?? DEFAULT_CASCADE_THRESHOLD;
    this.defaultBudgetUsd = config.defaultBudgetUsd;
    this.roleOverrides = config.roleOverrides;
    this.synthesisOverride = config.synthesisOverride;
    this.estimateOptions = config.estimateOptions;
  }

  /** Add or replace an agent. */
  register(agent: AgentDescriptor): this {
    this.registry.register(agent);
    return this;
  }

  /** Add or replace several agents. */
  registerAll(agents: readonly AgentDescriptor[]): this {
    for (const agent of agents) {
      this.registry.register(agent);
    }
    return this;
  }

  /** Remove an agent by id, returning whether it existed. */
  unregister(id: AgentId): boolean {
    return this.registry.remove(id);
  }

  /** The registered agents, in insertion order. */
  agents(): readonly AgentDescriptor[] {
    return this.registry.list();
  }

  /** Ask the regent for an arrangement, without executing it. */
  plan(task: Task): Arrangement {
    return this.regent.decide(task, this.registry.list());
  }

  /** Forecast the cost of a task's arrangement before any model call. Cascades are forecast at full escalation. */
  forecast(task: Task): ForecastResult {
    const arrangement = this.plan(task);
    const perStep = arrangement.steps.map((step, index) => {
      const agent = this.registry.get(step.agent);
      const isSynth = arrangement.topology === "parallel" && index === arrangement.steps.length - 1;
      const system = isSynth
        ? composeSynthesisSystem(task.system, this.synthesisOverride)
        : composeSystem(step.role, task.system, this.roleOverrides);
      const estimate = estimateTokens(system + task.input, this.estimateOptions);
      return { agent: step.agent, role: step.role, estimatedCostUsd: costOf(estimate, agent.cost) };
    });
    const estimatedCostUsd = perStep.reduce((sum, step) => sum + step.estimatedCostUsd, 0);
    return { arrangement, estimatedCostUsd, perStep };
  }

  /** Run a task end to end and return its auditable result. */
  async run(task: Task, options: RunOptions = {}): Promise<RunResult> {
    const arrangement = this.plan(task);
    const ceiling = options.budgetUsd ?? arrangement.budgetUsd ?? this.defaultBudgetUsd;
    const budget = new BudgetTracker(ceiling);
    const graph = new AgentGraph();
    const context: ExecutionContext = {
      client: this.client,
      resolve: (id) => this.registry.get(id),
      graph,
      budget,
      task,
      cascadeThreshold: this.cascadeThreshold,
      ...(this.roleOverrides !== undefined ? { roleOverrides: this.roleOverrides } : {}),
      ...(this.synthesisOverride !== undefined ? { synthesisOverride: this.synthesisOverride } : {}),
      ...(this.estimateOptions !== undefined ? { estimateOptions: this.estimateOptions } : {}),
    };

    const execution = await executeArrangement(arrangement, context);
    const view = graph.toJSON();
    const result: RunResult = {
      run: brandRunId(options.runId ?? crypto.randomUUID()),
      output: execution.output,
      topology: arrangement.topology,
      arrangement,
      nodes: view.nodes,
      edges: view.edges,
      cost: tallyOf(view.nodes),
      provenance: provenanceOf(view, execution.finalNode),
    };

    if (options.chain !== undefined) {
      await this.seal(options.chain, result, options.timestamp);
    }
    return result;
  }

  private async seal(
    chain: AuditChain,
    result: RunResult,
    timestamp: string | undefined,
  ): Promise<AuditEntry> {
    return timestamp !== undefined ? chain.append(result, { timestamp }) : chain.append(result);
  }

  /** A serializable snapshot of the pool and scalar configuration. The regent strategy is not serialized. */
  snapshot(): CoryphaeusSnapshot {
    return {
      agents: this.registry.list(),
      cascadeThreshold: this.cascadeThreshold,
      ...(this.defaultBudgetUsd !== undefined ? { defaultBudgetUsd: this.defaultBudgetUsd } : {}),
    };
  }

  /** Rebuild an orchestrator from a snapshot, a client, and an optional regent (the default heuristic otherwise). */
  static fromSnapshot(
    snapshot: CoryphaeusSnapshot,
    deps: { client: AgentClient; regent?: RegentStrategy },
  ): Coryphaeus {
    return new Coryphaeus({
      client: deps.client,
      agents: snapshot.agents,
      cascadeThreshold: snapshot.cascadeThreshold,
      ...(deps.regent !== undefined ? { regent: deps.regent } : {}),
      ...(snapshot.defaultBudgetUsd !== undefined ? { defaultBudgetUsd: snapshot.defaultBudgetUsd } : {}),
    });
  }
}
