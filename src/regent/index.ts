// The Regent, the pluggable coordinator. Given a task and the agent pool, it decides the arrangement: which
// agents to activate, the role each plays, the coordination topology, and the budget. The 1.0 Regent is a
// transparent heuristic, every decision is explained in plain language in the arrangement's rationale, which is
// the deliberate opposite of Fugu's opaque learned router. The 2027 roadmap swaps this for a learned strategy
// behind the same RegentStrategy seam (policies via bandits), with no change to the rest of the orchestrator.

import { costRank, qualityOf } from "../agent/index.js";
import { CoryphaeusError, invariant } from "../errors.js";
import { canPlay } from "../roles/index.js";
import type {
  AgentDescriptor,
  AgentId,
  Arrangement,
  ArrangementStep,
  Complexity,
  LatencyMode,
  Role,
  Task,
  TopologyKind,
} from "../types.js";

/** The seam every coordinator implements. A learned regent will slot in here unchanged. */
export interface RegentStrategy {
  decide(task: Task, agents: readonly AgentDescriptor[]): Arrangement;
}

/** Character thresholds that map input length to a coarse complexity estimate. */
export interface ComplexityThresholds {
  /** At or above this many characters the task is at least medium. Default 200. */
  readonly mediumChars: number;
  /** At or above this many characters the task is high. Default 800. */
  readonly highChars: number;
}

/** Configuration for the heuristic regent. */
export interface HeuristicRegentOptions {
  /** Force a topology instead of letting the heuristic choose. */
  readonly forceTopology?: TopologyKind;
  /** Maximum workers fanned out in a parallel arrangement. Default 3. */
  readonly maxParallelWorkers?: number;
  /** Maximum tiers tried in a cascade arrangement. Default 4. */
  readonly maxCascadeTiers?: number;
  /** Input-length thresholds for complexity estimation. */
  readonly complexityThresholds?: ComplexityThresholds;
  /** A hard USD ceiling stamped onto every arrangement this regent produces. */
  readonly defaultBudgetUsd?: number;
}

const DEFAULT_THRESHOLDS: ComplexityThresholds = { mediumChars: 200, highChars: 800 };
const DEFAULT_MAX_PARALLEL = 3;
const DEFAULT_MAX_CASCADE = 4;

/** Estimate a task's complexity from its input length when the caller did not state it. */
export function estimateComplexity(
  input: string,
  thresholds: ComplexityThresholds = DEFAULT_THRESHOLDS,
): Complexity {
  const length = input.trim().length;
  if (length >= thresholds.highChars) {
    return "high";
  }
  if (length >= thresholds.mediumChars) {
    return "medium";
  }
  return "low";
}

function orderByQuality(agents: readonly AgentDescriptor[]): AgentDescriptor[] {
  return [...agents].sort((a, b) => {
    const byQuality = qualityOf(b) - qualityOf(a);
    if (byQuality !== 0) {
      return byQuality;
    }
    const byCost = costRank(a) - costRank(b);
    return byCost !== 0 ? byCost : a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });
}

function orderByCost(agents: readonly AgentDescriptor[]): AgentDescriptor[] {
  return [...agents].sort((a, b) => {
    const byCost = costRank(a) - costRank(b);
    if (byCost !== 0) {
      return byCost;
    }
    const byQuality = qualityOf(b) - qualityOf(a);
    return byQuality !== 0 ? byQuality : a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });
}

function candidatesFor(role: Role, agents: readonly AgentDescriptor[]): AgentDescriptor[] {
  return agents.filter((agent) => canPlay(agent, role));
}

function preferDistinct(
  ordered: readonly AgentDescriptor[],
  used: ReadonlySet<AgentId>,
): AgentDescriptor | undefined {
  return ordered.find((agent) => !used.has(agent.id)) ?? ordered[0];
}

function selectTopology(
  complexity: Complexity,
  latency: LatencyMode,
  workerCount: number,
  options: HeuristicRegentOptions,
): TopologyKind {
  if (options.forceTopology !== undefined) {
    return options.forceTopology;
  }
  const canFanOut = workerCount >= 2;
  if (latency === "fast") {
    return complexity === "high" && canFanOut ? "cascade" : "single";
  }
  if (complexity === "low") {
    return "single";
  }
  if (complexity === "medium") {
    return "pipeline";
  }
  return canFanOut ? "parallel" : "pipeline";
}

function planSingle(agents: readonly AgentDescriptor[]): ArrangementStep[] {
  const worker = orderByQuality(candidatesFor("worker", agents))[0];
  invariant(worker !== undefined, "INVALID_ARRANGEMENT", "no registered agent can play the worker role");
  return [{ agent: worker.id, role: "worker" }];
}

function planPipeline(agents: readonly AgentDescriptor[]): ArrangementStep[] {
  const worker = orderByQuality(candidatesFor("worker", agents))[0];
  invariant(worker !== undefined, "INVALID_ARRANGEMENT", "no registered agent can play the worker role");
  const used = new Set<AgentId>();
  const steps: ArrangementStep[] = [];

  const thinker = preferDistinct(orderByQuality(candidatesFor("thinker", agents)), used);
  if (thinker !== undefined) {
    steps.push({ agent: thinker.id, role: "thinker" });
    used.add(thinker.id);
  }

  const chosenWorker = preferDistinct(orderByQuality(candidatesFor("worker", agents)), used) ?? worker;
  steps.push({ agent: chosenWorker.id, role: "worker" });
  used.add(chosenWorker.id);

  const verifier = preferDistinct(orderByQuality(candidatesFor("verifier", agents)), used);
  if (verifier !== undefined) {
    steps.push({ agent: verifier.id, role: "verifier" });
  }
  return steps;
}

function planParallel(
  agents: readonly AgentDescriptor[],
  options: HeuristicRegentOptions,
): ArrangementStep[] {
  const workerCands = orderByQuality(candidatesFor("worker", agents));
  invariant(
    workerCands.length >= 2,
    "INVALID_ARRANGEMENT",
    "parallel topology needs at least two worker agents",
  );
  const limit = Math.max(2, options.maxParallelWorkers ?? DEFAULT_MAX_PARALLEL);
  const workers = workerCands.slice(0, limit);
  const steps: ArrangementStep[] = workers.map((agent) => ({ agent: agent.id, role: "worker" as Role }));

  const used = new Set<AgentId>(workers.map((agent) => agent.id));
  const verifierCands = orderByQuality(candidatesFor("verifier", agents));
  const synthesizer = preferDistinct(verifierCands, used);
  if (synthesizer !== undefined) {
    steps.push({ agent: synthesizer.id, role: "verifier" });
  } else {
    // No verifier-capable agent: the highest-quality worker synthesizes, in the worker role, so role
    // permissions are never violated. The executor treats the last step as the synthesizer regardless of role.
    steps.push({ agent: (workers[0] as AgentDescriptor).id, role: "worker" });
  }
  return steps;
}

function planCascade(agents: readonly AgentDescriptor[], options: HeuristicRegentOptions): ArrangementStep[] {
  const workerCands = orderByCost(candidatesFor("worker", agents));
  invariant(
    workerCands.length >= 2,
    "INVALID_ARRANGEMENT",
    "cascade topology needs at least two worker agents",
  );
  const limit = Math.max(2, options.maxCascadeTiers ?? DEFAULT_MAX_CASCADE);
  return workerCands.slice(0, limit).map((agent) => ({ agent: agent.id, role: "worker" as Role }));
}

function rationaleFor(
  topology: TopologyKind,
  complexity: Complexity,
  latency: LatencyMode,
  steps: readonly ArrangementStep[],
  forced: boolean,
): string {
  const forcedNote = forced
    ? "forced by configuration"
    : `chosen for complexity=${complexity}, latency=${latency}`;
  switch (topology) {
    case "single":
      return `Single worker (${forcedNote}): one capable agent answers directly, the fast, lowest-cost path and the analogue of base Fugu.`;
    case "pipeline":
      return `Pipeline of ${steps.length} (${forcedNote}): roles run in sequence so each stage refines the last, Thinker plans, Worker executes, Verifier checks.`;
    case "parallel":
      return `Parallel debate across ${steps.length - 1} workers then a synthesizer (${forcedNote}): independent answers are merged with provenance, the broadest coverage for a hard task.`;
    case "cascade":
      return `Cascade of ${steps.length} tiers cheapest first (${forcedNote}): escalate to a stronger agent only when a tier is not confident enough, trading latency for cost control.`;
  }
}

/** The heuristic 1.0 regent. Transparent, configurable, and explained in every arrangement's rationale. */
export class HeuristicRegent implements RegentStrategy {
  private readonly options: HeuristicRegentOptions;

  constructor(options: HeuristicRegentOptions = {}) {
    if (options.maxParallelWorkers !== undefined) {
      invariant(options.maxParallelWorkers >= 2, "INVALID_CONFIG", "maxParallelWorkers must be at least 2");
    }
    if (options.maxCascadeTiers !== undefined) {
      invariant(options.maxCascadeTiers >= 2, "INVALID_CONFIG", "maxCascadeTiers must be at least 2");
    }
    if (options.defaultBudgetUsd !== undefined) {
      invariant(
        Number.isFinite(options.defaultBudgetUsd) && options.defaultBudgetUsd >= 0,
        "INVALID_CONFIG",
        "defaultBudgetUsd must be a non-negative finite number",
      );
    }
    this.options = options;
  }

  decide(task: Task, agents: readonly AgentDescriptor[]): Arrangement {
    invariant(task.input.trim().length > 0, "INVALID_TASK", "task input must be a non-empty string");
    invariant(agents.length > 0, "INVALID_ARRANGEMENT", "the agent pool is empty");

    const thresholds = this.options.complexityThresholds ?? DEFAULT_THRESHOLDS;
    const complexity = task.complexity ?? estimateComplexity(task.input, thresholds);
    const latency = task.latencyMode ?? "deep";
    const workerCount = candidatesFor("worker", agents).length;
    const topology = selectTopology(complexity, latency, workerCount, this.options);

    if ((topology === "parallel" || topology === "cascade") && workerCount < 2) {
      throw new CoryphaeusError(
        "INVALID_ARRANGEMENT",
        `${topology} topology needs at least two worker agents, found ${workerCount}`,
      );
    }

    let steps: ArrangementStep[];
    switch (topology) {
      case "single":
        steps = planSingle(agents);
        break;
      case "pipeline":
        steps = planPipeline(agents);
        break;
      case "parallel":
        steps = planParallel(agents, this.options);
        break;
      case "cascade":
        steps = planCascade(agents, this.options);
        break;
    }

    const rationale = rationaleFor(
      topology,
      complexity,
      latency,
      steps,
      this.options.forceTopology !== undefined,
    );
    return {
      topology,
      steps,
      rationale,
      ...(this.options.defaultBudgetUsd !== undefined ? { budgetUsd: this.options.defaultBudgetUsd } : {}),
    };
  }
}

/** Build the default heuristic regent. */
export function createRegent(options: HeuristicRegentOptions = {}): RegentStrategy {
  return new HeuristicRegent(options);
}
