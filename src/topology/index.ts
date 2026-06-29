// Coordination topologies, declarable and inspectable. Each executor runs an arrangement by invoking agents
// through the injected client, threading the right context between them and recording every call into the agent
// graph. Four shapes cover the space: single (one worker, the fast path), pipeline (Thinker to Worker to
// Verifier, each refines the last), parallel (independent workers then a governed synthesizer), and cascade
// (cheapest first, escalate only when a tier is not confident enough). Budget is reserved before any dispatch.

import type { BudgetTracker } from "../budget/index.js";
import { costOf, type EstimateOptions, estimateTokens } from "../budget/index.js";
import { invariant } from "../errors.js";
import type { AgentGraph } from "../graph/index.js";
import { composeSystem } from "../roles/index.js";
import { composeSynthesisSystem } from "../synthesis/index.js";
import type {
  AgentClient,
  AgentContribution,
  AgentDescriptor,
  AgentId,
  Arrangement,
  GraphNode,
  NodeId,
  Role,
  Task,
} from "../types.js";

/** Everything an executor needs: the client, the agent resolver, the graph and budget, and the run options. */
export interface ExecutionContext {
  readonly client: AgentClient;
  readonly resolve: (id: AgentId) => AgentDescriptor;
  readonly graph: AgentGraph;
  readonly budget: BudgetTracker;
  readonly task: Task;
  /** A cascade stops escalating once a tier reports confidence at or above this value. Default 0.7. */
  readonly cascadeThreshold: number;
  readonly roleOverrides?: Partial<Record<Role, string>>;
  readonly synthesisOverride?: string;
  readonly estimateOptions?: EstimateOptions;
}

/** What an executor returns: the node holding the final answer, that answer, and every contribution made. */
export interface ExecutionResult {
  readonly finalNode: NodeId;
  readonly output: string;
  readonly contributions: readonly AgentContribution[];
}

interface StepOutcome {
  readonly node: GraphNode;
  readonly contribution: AgentContribution;
  readonly confidence: number;
}

function forecastStep(
  agent: AgentDescriptor,
  system: string,
  taskText: string,
  priorText: string,
  ctx: ExecutionContext,
): number {
  const estimate = estimateTokens(system + taskText + priorText, ctx.estimateOptions);
  return costOf(estimate, agent.cost);
}

async function dispatch(
  agentRef: AgentId,
  role: Role,
  taskText: string,
  system: string,
  priors: readonly AgentContribution[],
  ctx: ExecutionContext,
): Promise<StepOutcome> {
  const agent = ctx.resolve(agentRef);
  // Snapshot the priors so the recorded invocation is immutable even when the caller threads a growing array.
  const result = await ctx.client.invoke({
    agent,
    role,
    task: taskText,
    system,
    priorContributions: [...priors],
  });
  invariant(
    typeof result.content === "string",
    "INVALID_STATE",
    "agent client returned a non-string content",
  );
  const inputTokens =
    result.inputTokens ?? estimateTokens(system + taskText, ctx.estimateOptions).inputTokens;
  const outputTokens =
    result.outputTokens ?? estimateTokens(result.content, { expectedOutputTokens: 0 }).inputTokens;
  const cachedTokens = result.cachedTokens ?? 0;
  const costUsd = costOf({ inputTokens, outputTokens, cachedTokens }, agent.cost);
  const node = ctx.graph.addNode({
    id: ctx.graph.mintId(),
    agent: agent.id,
    role,
    model: agent.model,
    input: taskText,
    output: result.content,
    inputTokens,
    outputTokens,
    cachedTokens,
    costUsd,
  });
  ctx.budget.charge(costUsd);
  return {
    node,
    contribution: { node: node.id, agent: agent.id, role, content: result.content },
    confidence: result.confidence ?? 1,
  };
}

function priorText(priors: readonly AgentContribution[]): string {
  return priors.map((p) => p.content).join("");
}

async function invokeStep(
  agentRef: AgentId,
  role: Role,
  taskText: string,
  system: string,
  priors: readonly AgentContribution[],
  ctx: ExecutionContext,
): Promise<StepOutcome> {
  ctx.budget.assertCanAfford(forecastStep(ctx.resolve(agentRef), system, taskText, priorText(priors), ctx));
  return dispatch(agentRef, role, taskText, system, priors, ctx);
}

async function executeSingle(arrangement: Arrangement, ctx: ExecutionContext): Promise<ExecutionResult> {
  const step = arrangement.steps[0];
  invariant(step !== undefined, "INVALID_ARRANGEMENT", "single topology needs one step");
  const system = composeSystem(step.role, ctx.task.system, ctx.roleOverrides);
  const outcome = await invokeStep(step.agent, step.role, ctx.task.input, system, [], ctx);
  return { finalNode: outcome.node.id, output: outcome.node.output, contributions: [outcome.contribution] };
}

async function executePipeline(arrangement: Arrangement, ctx: ExecutionContext): Promise<ExecutionResult> {
  invariant(arrangement.steps.length > 0, "INVALID_ARRANGEMENT", "pipeline topology needs at least one step");
  const contributions: AgentContribution[] = [];
  let previous: NodeId | undefined;
  let last: StepOutcome | undefined;
  for (const step of arrangement.steps) {
    const system = composeSystem(step.role, ctx.task.system, ctx.roleOverrides);
    const outcome = await invokeStep(step.agent, step.role, ctx.task.input, system, contributions, ctx);
    if (previous !== undefined) {
      ctx.graph.addEdge(previous, outcome.node.id);
    }
    contributions.push(outcome.contribution);
    previous = outcome.node.id;
    last = outcome;
  }
  const final = last as StepOutcome;
  return { finalNode: final.node.id, output: final.node.output, contributions };
}

async function executeParallel(arrangement: Arrangement, ctx: ExecutionContext): Promise<ExecutionResult> {
  invariant(
    arrangement.steps.length >= 2,
    "INVALID_ARRANGEMENT",
    "parallel topology needs workers and a synthesizer",
  );
  const workerSteps = arrangement.steps.slice(0, -1);
  const synthStep = arrangement.steps[arrangement.steps.length - 1] as Arrangement["steps"][number];

  // Reserve budget for every worker against the running ledger before dispatching any of them concurrently.
  let committed = 0;
  for (const step of workerSteps) {
    const forecast = forecastStep(
      ctx.resolve(step.agent),
      composeSystem(step.role, ctx.task.system, ctx.roleOverrides),
      ctx.task.input,
      "",
      ctx,
    );
    ctx.budget.assertCanAfford(committed + forecast);
    committed += forecast;
  }
  const workerOutcomes = await Promise.all(
    workerSteps.map((step) =>
      dispatch(
        step.agent,
        step.role,
        ctx.task.input,
        composeSystem(step.role, ctx.task.system, ctx.roleOverrides),
        [],
        ctx,
      ),
    ),
  );
  const contributions = workerOutcomes.map((outcome) => outcome.contribution);

  const synthSystem = composeSynthesisSystem(ctx.task.system, ctx.synthesisOverride);
  const synth = await invokeStep(
    synthStep.agent,
    synthStep.role,
    ctx.task.input,
    synthSystem,
    contributions,
    ctx,
  );
  for (const outcome of workerOutcomes) {
    ctx.graph.addEdge(outcome.node.id, synth.node.id);
  }
  return {
    finalNode: synth.node.id,
    output: synth.node.output,
    contributions: [...contributions, synth.contribution],
  };
}

async function executeCascade(arrangement: Arrangement, ctx: ExecutionContext): Promise<ExecutionResult> {
  invariant(arrangement.steps.length > 0, "INVALID_ARRANGEMENT", "cascade topology needs at least one tier");
  const contributions: AgentContribution[] = [];
  let previous: StepOutcome | undefined;
  let final: StepOutcome | undefined;
  for (const step of arrangement.steps) {
    const priors = previous !== undefined ? [previous.contribution] : [];
    const system = composeSystem(step.role, ctx.task.system, ctx.roleOverrides);
    const outcome = await invokeStep(step.agent, step.role, ctx.task.input, system, priors, ctx);
    if (previous !== undefined) {
      ctx.graph.addEdge(previous.node.id, outcome.node.id);
    }
    contributions.push(outcome.contribution);
    final = outcome;
    if (outcome.confidence >= ctx.cascadeThreshold) {
      break;
    }
    previous = outcome;
  }
  const stop = final as StepOutcome;
  return { finalNode: stop.node.id, output: stop.node.output, contributions };
}

/** Run an arrangement to completion, dispatching by its topology. */
export function executeArrangement(
  arrangement: Arrangement,
  ctx: ExecutionContext,
): Promise<ExecutionResult> {
  switch (arrangement.topology) {
    case "single":
      return executeSingle(arrangement, ctx);
    case "pipeline":
      return executePipeline(arrangement, ctx);
    case "parallel":
      return executeParallel(arrangement, ctx);
    case "cascade":
      return executeCascade(arrangement, ctx);
  }
}
