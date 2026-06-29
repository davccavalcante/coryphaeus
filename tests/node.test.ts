import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { CoryphaeusError } from "../src/errors.js";
import { loadAgents, loadRun, loadTask, readJsonFile } from "../src/node/index.js";

let dir: string;

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "coryphaeus-node-"));
});

afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
});

function write(name: string, value: unknown): string {
  const path = join(dir, name);
  writeFileSync(path, typeof value === "string" ? value : JSON.stringify(value));
  return path;
}

describe("loadAgents", () => {
  it("loads and validates a roster", () => {
    const path = write("agents.json", [
      {
        id: "w",
        provider: "anthropic",
        model: "claude",
        roles: ["worker"],
        quality: 0.8,
        cost: { inputPerMTok: 3, outputPerMTok: 15 },
      },
      { id: "v", provider: "google", model: "gemini", roles: ["verifier"] },
    ]);
    const agents = loadAgents(path);
    expect(agents.map((a) => a.id)).toEqual(["w", "v"]);
    expect(agents[0]?.roles).toEqual(["worker"]);
  });

  it("rejects a non-array and a malformed agent", () => {
    expect(() => loadAgents(write("bad.json", { id: "w" }))).toThrow(/array of agents/);
    expect(() => loadAgents(write("bad2.json", [{ id: 1, provider: "p", model: "m" }]))).toThrow(
      /id must be a string/,
    );
  });
});

describe("loadTask", () => {
  it("loads a task with hints", () => {
    const task = loadTask(write("task.json", { input: "Solve it", complexity: "high", latencyMode: "deep" }));
    expect(task).toEqual({ input: "Solve it", complexity: "high", latencyMode: "deep" });
  });

  it("rejects a bad input and a bad hint", () => {
    expect(() => loadTask(write("t1.json", { input: "" }))).toThrow(/non-empty/);
    expect(() => loadTask(write("t2.json", { input: "ok", complexity: "huge" }))).toThrow(/complexity/);
  });
});

describe("loadRun and readJsonFile", () => {
  it("loads a saved run graph", () => {
    const run = loadRun(write("run.json", { run: "r", output: "o", nodes: [], edges: [] }));
    expect(run.nodes).toEqual([]);
  });

  it("rejects a run without node and edge arrays", () => {
    expect(() => loadRun(write("badrun.json", { run: "r" }))).toThrow(/nodes array/);
  });

  it("throws a typed error on invalid JSON and a missing file", () => {
    expect(() => readJsonFile(write("broken.json", "{ not json"))).toThrow(/invalid JSON/);
    expect(() => readJsonFile(join(dir, "absent.json"))).toThrow(CoryphaeusError);
  });
});
