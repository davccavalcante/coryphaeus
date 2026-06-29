// Synthesis, the sixth component: a governed aggregator that turns several agents' contributions into one
// answer while keeping provenance, which agent said what. A parallel arrangement ends here. Synthesis has two
// faces: a system scaffold for an agent synthesizer (used when a verifier-capable agent merges the candidates),
// and a deterministic governed merge that needs no model call and is fully reproducible for audit.

import { invariant } from "../errors.js";
import { roleLabel } from "../roles/index.js";
import type { AgentContribution, Task } from "../types.js";

/** The default system scaffold for an agent acting as synthesizer over several candidate answers. */
export const SYNTHESIS_SCAFFOLD =
  "You are the Synthesizer. You are given several candidate answers from independent agents. Produce one best answer: keep what they agree on, resolve conflicts with reasons, and discard the weaker material. Emit only the final answer.";

/** Compose the synthesizer's full system instruction: the synthesis scaffold then the task's own system text. */
export function composeSynthesisSystem(taskSystem?: string, override?: string): string {
  const scaffold = override !== undefined && override.length > 0 ? override : SYNTHESIS_SCAFFOLD;
  return taskSystem !== undefined && taskSystem.length > 0 ? `${scaffold}\n\n${taskSystem}` : scaffold;
}

/**
 * A deterministic, model-free synthesis. It lays out each contribution with its role and agent attribution and
 * names the task it answers. Because it derives only from the inputs, the same contributions always yield the
 * same text, which is what makes a governed run reproducible when no synthesizer agent is used.
 */
export function governedSynthesis(task: Task, contributions: readonly AgentContribution[]): string {
  invariant(contributions.length > 0, "INVALID_STATE", "synthesis needs at least one contribution");
  const header = `Synthesis for task: ${task.input.split(/\r?\n/, 1)[0] ?? ""}`;
  const body = contributions
    .map(
      (contribution, index) =>
        `${index + 1}. ${roleLabel(contribution.role)} (${contribution.agent}): ${contribution.content}`,
    )
    .join("\n");
  return `${header}\n${body}`;
}
