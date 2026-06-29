// Cost control. Coryphaeus stacks several model calls per task, so unpredictable cost is one of the four dated
// Fugu weaknesses the open version answers head on. This module owns the token-and-dollar arithmetic: it
// estimates tokens from text, prices a call against a per-agent cost profile, and enforces a hard USD ceiling
// with a typed BUDGET_EXCEEDED failure before a call that would breach it is ever dispatched.

import { CoryphaeusError, invariant } from "../errors.js";
import type { CostProfile, CostTally } from "../types.js";

/** A zero-cost profile, the price of an agent that declares no cost model. */
export const ZERO_COST: CostProfile = { inputPerMTok: 0, outputPerMTok: 0, cachedPerMTok: 0 };

/** A token count split into uncached input, output, and cached input. */
export interface TokenEstimate {
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly cachedTokens: number;
}

/** Options for {@link estimateTokens}: the average characters per token and an assumed output size. */
export interface EstimateOptions {
  /** Average characters per token used to estimate input length. Default 4. */
  readonly charsPerToken?: number;
  /** Output tokens to assume when forecasting a call whose output is not yet known. Default 512. */
  readonly expectedOutputTokens?: number;
}

const DEFAULT_CHARS_PER_TOKEN = 4;
const DEFAULT_EXPECTED_OUTPUT_TOKENS = 512;

/** Estimate a token split from input text and an assumed output size. A coarse chars-per-token heuristic. */
export function estimateTokens(input: string, options: EstimateOptions = {}): TokenEstimate {
  const charsPerToken = options.charsPerToken ?? DEFAULT_CHARS_PER_TOKEN;
  invariant(charsPerToken > 0, "INVALID_CONFIG", "charsPerToken must be positive");
  const expectedOutput = options.expectedOutputTokens ?? DEFAULT_EXPECTED_OUTPUT_TOKENS;
  invariant(expectedOutput >= 0, "INVALID_CONFIG", "expectedOutputTokens must be non-negative");
  return {
    inputTokens: Math.ceil(input.length / charsPerToken),
    outputTokens: expectedOutput,
    cachedTokens: 0,
  };
}

/** Price a token split against a cost profile, returning the USD cost. */
export function costOf(tokens: TokenEstimate, profile: CostProfile = ZERO_COST): number {
  const cachedRate = profile.cachedPerMTok ?? profile.inputPerMTok;
  const cost =
    (tokens.inputTokens / 1_000_000) * profile.inputPerMTok +
    (tokens.outputTokens / 1_000_000) * profile.outputPerMTok +
    (tokens.cachedTokens / 1_000_000) * cachedRate;
  invariant(Number.isFinite(cost), "NUMERIC", "computed cost is not finite");
  return cost;
}

/** An empty tally, the additive identity for {@link addToTally}. */
export function emptyTally(): CostTally {
  return { inputTokens: 0, outputTokens: 0, cachedTokens: 0, costUsd: 0 };
}

/** Add a priced token split to a running tally. */
export function addToTally(tally: CostTally, tokens: TokenEstimate, costUsd: number): CostTally {
  return {
    inputTokens: tally.inputTokens + tokens.inputTokens,
    outputTokens: tally.outputTokens + tokens.outputTokens,
    cachedTokens: tally.cachedTokens + tokens.cachedTokens,
    costUsd: tally.costUsd + costUsd,
  };
}

/**
 * A running USD ledger with an optional hard ceiling. The orchestrator forecasts the next call before
 * dispatching it: if committing that forecast would breach the ceiling, {@link assertCanAfford} throws a typed
 * BUDGET_EXCEEDED error and the call is never made. Actual spend is recorded with {@link charge} after a call.
 */
export class BudgetTracker {
  private spent = 0;
  readonly ceilingUsd: number | undefined;

  constructor(ceilingUsd?: number) {
    if (ceilingUsd !== undefined) {
      invariant(
        Number.isFinite(ceilingUsd) && ceilingUsd >= 0,
        "INVALID_CONFIG",
        "budget ceiling must be a non-negative finite number",
      );
    }
    this.ceilingUsd = ceilingUsd;
  }

  /** Total USD recorded so far. */
  get spentUsd(): number {
    return this.spent;
  }

  /** USD left under the ceiling, or undefined when there is no ceiling. */
  remainingUsd(): number | undefined {
    return this.ceilingUsd === undefined ? undefined : this.ceilingUsd - this.spent;
  }

  /** Whether an additional cost would stay within the ceiling. Always true when there is no ceiling. */
  canAfford(costUsd: number): boolean {
    return this.ceilingUsd === undefined || this.spent + costUsd <= this.ceilingUsd + 1e-12;
  }

  /** Throw BUDGET_EXCEEDED unless an additional cost would stay within the ceiling. */
  assertCanAfford(costUsd: number): void {
    if (!this.canAfford(costUsd)) {
      const ceiling = this.ceilingUsd as number;
      throw new CoryphaeusError(
        "BUDGET_EXCEEDED",
        `next step forecast at ${costUsd.toFixed(6)} USD would breach the ${ceiling.toFixed(
          6,
        )} USD ceiling with ${this.spent.toFixed(6)} USD already spent`,
      );
    }
  }

  /** Record actual spend. */
  charge(costUsd: number): void {
    invariant(Number.isFinite(costUsd) && costUsd >= 0, "NUMERIC", "charge must be a non-negative number");
    this.spent += costUsd;
  }

  /** Reset the ledger to zero spend, keeping the ceiling. */
  reset(): void {
    this.spent = 0;
  }
}
