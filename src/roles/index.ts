// Role assignment, the part Fugu hides and Coryphaeus exposes. Every agent in an arrangement is cast in one of
// three roles, and each role carries a plain-language system scaffold that is prepended to the developer's own
// system instruction. The scaffolds are exported and overridable, so a developer sees and controls exactly how
// the Thinker, Worker, and Verifier are framed rather than trusting an opaque coordinator to decide silently.

import { invariant } from "../errors.js";
import type { AgentDescriptor, Role } from "../types.js";

/** The three roles, in pipeline order. */
export const ROLES: readonly Role[] = ["thinker", "worker", "verifier"] as const;

/** The default system scaffold for each role, prepended to the task's own system instruction. */
export const ROLE_SCAFFOLDS: Readonly<Record<Role, string>> = {
  thinker:
    "You are the Thinker. Decompose the problem, reason about it step by step, and produce a clear plan or analysis. Do not write the final deliverable; hand a structured plan to the Worker.",
  worker:
    "You are the Worker. Execute the task and produce the concrete, complete deliverable. Use any plan or analysis the Thinker provided. Be precise and do not restate the plan.",
  verifier:
    "You are the Verifier. Check the prior output for correctness, completeness, and faithfulness to the task. Repair any defects you find and emit the corrected, final answer, nothing else.",
} as const;

/** A human-readable label for a role. */
export function roleLabel(role: Role): string {
  return role.charAt(0).toUpperCase() + role.slice(1);
}

/** The system scaffold for a role, from a custom map when given, otherwise the default. */
export function roleScaffold(role: Role, overrides?: Partial<Record<Role, string>>): string {
  const override = overrides?.[role];
  return override !== undefined && override.length > 0 ? override : ROLE_SCAFFOLDS[role];
}

/**
 * Compose the full system instruction handed to an agent: the role scaffold first, then the task's own system
 * instruction when present. The two are separated by a blank line so the model reads role then context.
 */
export function composeSystem(
  role: Role,
  taskSystem?: string,
  overrides?: Partial<Record<Role, string>>,
): string {
  const scaffold = roleScaffold(role, overrides);
  return taskSystem !== undefined && taskSystem.length > 0 ? `${scaffold}\n\n${taskSystem}` : scaffold;
}

/** Whether an agent is permitted to play a role. An agent with no declared roles may play any role. */
export function canPlay(agent: AgentDescriptor, role: Role): boolean {
  return agent.roles === undefined || agent.roles.includes(role);
}

/** Assert that a value is one of the three roles, narrowing it. */
export function assertRole(value: unknown): asserts value is Role {
  invariant(
    value === "thinker" || value === "worker" || value === "verifier",
    "INVALID_ROLE",
    `role must be one of ${ROLES.join(", ")}, got ${String(value)}`,
  );
}
