import { describe, expect, it } from "vitest";
import {
  addToTally,
  BudgetTracker,
  costOf,
  emptyTally,
  estimateTokens,
  ZERO_COST,
} from "../src/budget/index.js";
import { CoryphaeusError } from "../src/errors.js";

describe("estimateTokens", () => {
  it("estimates input tokens from length and uses the default output assumption", () => {
    const estimate = estimateTokens("12345678");
    expect(estimate.inputTokens).toBe(2);
    expect(estimate.outputTokens).toBe(512);
    expect(estimate.cachedTokens).toBe(0);
  });

  it("honors custom charsPerToken and expectedOutputTokens", () => {
    const estimate = estimateTokens("abcdefghij", { charsPerToken: 5, expectedOutputTokens: 0 });
    expect(estimate.inputTokens).toBe(2);
    expect(estimate.outputTokens).toBe(0);
  });

  it("rejects a non-positive charsPerToken and a negative expectedOutputTokens", () => {
    expect(() => estimateTokens("x", { charsPerToken: 0 })).toThrow(CoryphaeusError);
    expect(() => estimateTokens("x", { expectedOutputTokens: -1 })).toThrow(/non-negative/);
  });
});

describe("costOf", () => {
  it("prices input, output, and cached tokens against a profile", () => {
    const cost = costOf(
      { inputTokens: 1_000_000, outputTokens: 1_000_000, cachedTokens: 1_000_000 },
      { inputPerMTok: 3, outputPerMTok: 15, cachedPerMTok: 0.3 },
    );
    expect(cost).toBeCloseTo(18.3, 10);
  });

  it("defaults the cached rate to the input rate and costs nothing under the zero profile", () => {
    expect(
      costOf(
        { inputTokens: 0, outputTokens: 0, cachedTokens: 2_000_000 },
        { inputPerMTok: 4, outputPerMTok: 9 },
      ),
    ).toBeCloseTo(8, 10);
    expect(costOf({ inputTokens: 1_000_000, outputTokens: 1_000_000, cachedTokens: 0 }, ZERO_COST)).toBe(0);
  });
});

describe("tally", () => {
  it("accumulates token splits and cost", () => {
    const tally = addToTally(emptyTally(), { inputTokens: 10, outputTokens: 5, cachedTokens: 1 }, 0.5);
    expect(tally).toEqual({ inputTokens: 10, outputTokens: 5, cachedTokens: 1, costUsd: 0.5 });
  });
});

describe("BudgetTracker", () => {
  it("tracks spend and remaining under a ceiling", () => {
    const budget = new BudgetTracker(1);
    expect(budget.remainingUsd()).toBe(1);
    budget.charge(0.4);
    expect(budget.spentUsd).toBeCloseTo(0.4, 10);
    expect(budget.remainingUsd()).toBeCloseTo(0.6, 10);
    expect(budget.canAfford(0.6)).toBe(true);
    expect(budget.canAfford(0.7)).toBe(false);
  });

  it("never constrains spend when there is no ceiling", () => {
    const budget = new BudgetTracker();
    expect(budget.remainingUsd()).toBeUndefined();
    expect(budget.canAfford(1_000_000)).toBe(true);
    budget.assertCanAfford(1_000_000);
  });

  it("throws BUDGET_EXCEEDED when a charge would breach the ceiling", () => {
    const budget = new BudgetTracker(0.5);
    budget.charge(0.4);
    expect(() => budget.assertCanAfford(0.2)).toThrow(CoryphaeusError);
    try {
      budget.assertCanAfford(0.2);
    } catch (error) {
      expect((error as CoryphaeusError).code).toBe("BUDGET_EXCEEDED");
    }
  });

  it("validates the ceiling and the charge amount, and resets to zero", () => {
    expect(() => new BudgetTracker(-1)).toThrow(/non-negative/);
    const budget = new BudgetTracker(1);
    expect(() => budget.charge(-1)).toThrow(CoryphaeusError);
    budget.charge(0.5);
    budget.reset();
    expect(budget.spentUsd).toBe(0);
  });
});
