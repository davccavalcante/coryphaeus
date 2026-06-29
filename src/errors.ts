// The single error type for Coryphaeus. Every failure carries a stable, machine-readable code so callers branch
// on `error.code`, never on message text. `invariant` is the one assertion helper the whole library uses.

/** Stable, machine-readable error codes. Callers branch on these, never on the message. */
export type CoryphaeusErrorCode =
  | "INVALID_CONFIG"
  | "INVALID_AGENT"
  | "INVALID_TASK"
  | "INVALID_ROLE"
  | "INVALID_TOPOLOGY"
  | "INVALID_ARRANGEMENT"
  | "BUDGET_EXCEEDED"
  | "INVALID_STATE"
  | "INVALID_SNAPSHOT"
  | "NUMERIC";

/** The one error type the library throws. */
export class CoryphaeusError extends Error {
  readonly code: CoryphaeusErrorCode;

  constructor(code: CoryphaeusErrorCode, message: string) {
    super(message);
    this.name = "CoryphaeusError";
    this.code = code;
  }
}

/** Throw a {@link CoryphaeusError} with `code` unless `condition` holds. Narrows the type on the happy path. */
export function invariant(condition: unknown, code: CoryphaeusErrorCode, message: string): asserts condition {
  if (!condition) {
    throw new CoryphaeusError(code, message);
  }
}
