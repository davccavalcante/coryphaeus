import { describe, expect, it } from "vitest";
import {
  assertRole,
  canPlay,
  composeSystem,
  ROLE_SCAFFOLDS,
  ROLES,
  roleLabel,
  roleScaffold,
} from "../src/roles/index.js";
import { generalist, thinker1, worker1 } from "./helpers.js";

describe("roles", () => {
  it("lists the three roles in pipeline order", () => {
    expect(ROLES).toEqual(["thinker", "worker", "verifier"]);
  });

  it("labels a role with a capitalized name", () => {
    expect(roleLabel("verifier")).toBe("Verifier");
  });

  it("returns the default scaffold and honors an override", () => {
    expect(roleScaffold("worker")).toBe(ROLE_SCAFFOLDS.worker);
    expect(roleScaffold("worker", { worker: "Custom worker brief." })).toBe("Custom worker brief.");
    expect(roleScaffold("worker", { worker: "" })).toBe(ROLE_SCAFFOLDS.worker);
  });

  it("composes the scaffold ahead of the task system, when present", () => {
    expect(composeSystem("thinker", "Be terse.")).toBe(`${ROLE_SCAFFOLDS.thinker}\n\nBe terse.`);
    expect(composeSystem("thinker")).toBe(ROLE_SCAFFOLDS.thinker);
  });

  it("permits any role for an unrestricted agent and only declared roles otherwise", () => {
    expect(canPlay(generalist, "verifier")).toBe(true);
    expect(canPlay(thinker1, "thinker")).toBe(true);
    expect(canPlay(worker1, "thinker")).toBe(false);
  });

  it("narrows valid roles and rejects invalid ones", () => {
    expect(() => assertRole("worker")).not.toThrow();
    expect(() => assertRole("synthesizer")).toThrow(/role must be/);
  });
});
