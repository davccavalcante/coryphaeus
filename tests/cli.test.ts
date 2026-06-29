import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AuditChain } from "../src/audit/index.js";
import { type CliIO, run } from "../src/cli/commands.js";

let dir: string;
let agentsPath: string;
let taskPath: string;

function capture(): { io: CliIO; out: string[]; err: string[] } {
  const out: string[] = [];
  const err: string[] = [];
  return { io: { write: (line) => out.push(line), error: (line) => err.push(line) }, out, err };
}

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "coryphaeus-cli-"));
  agentsPath = join(dir, "agents.json");
  taskPath = join(dir, "task.json");
  writeFileSync(
    agentsPath,
    JSON.stringify([
      {
        id: "thinker",
        provider: "openai",
        model: "o-think",
        roles: ["thinker"],
        quality: 0.9,
        cost: { inputPerMTok: 5, outputPerMTok: 15 },
      },
      {
        id: "worker",
        provider: "anthropic",
        model: "claude",
        roles: ["worker"],
        quality: 0.8,
        cost: { inputPerMTok: 3, outputPerMTok: 15 },
      },
      {
        id: "verifier",
        provider: "google",
        model: "gemini",
        roles: ["verifier"],
        quality: 0.85,
        cost: { inputPerMTok: 1, outputPerMTok: 5 },
      },
    ]),
  );
  writeFileSync(taskPath, JSON.stringify({ input: "x".repeat(300) }));
});

afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe("meta commands", () => {
  it("prints the version, help, and help for no command", async () => {
    const v = capture();
    expect(await run(["--version"], v.io)).toBe(0);
    expect(v.out[0]).toBe("1.0.0");

    const h = capture();
    expect(await run(["--help"], h.io)).toBe(0);
    expect(h.out.join("\n")).toContain("coryphaeus");

    const none = capture();
    expect(await run([], none.io)).toBe(0);
    expect(none.out.join("\n")).toContain("coryphaeus");
  });

  it("returns code 2 for an unknown command and a missing argument", async () => {
    const unknown = capture();
    expect(await run(["frobnicate"], unknown.io)).toBe(2);
    expect(unknown.err.join("\n")).toContain("unknown command");

    const missing = capture();
    expect(await run(["plan"], missing.io)).toBe(2);
  });
});

describe("plan", () => {
  it("prints the arrangement and a forecast", async () => {
    const c = capture();
    expect(await run(["plan", taskPath, "--agents", agentsPath], c.io)).toBe(0);
    const text = c.out.join("\n");
    expect(text).toContain("topology pipeline");
    expect(text).toContain("forecast:");
  });

  it("prints JSON with --json", async () => {
    const c = capture();
    expect(await run(["plan", taskPath, "--agents", agentsPath, "--json"], c.io)).toBe(0);
    expect(JSON.parse(c.out.join("\n")).arrangement.topology).toBe("pipeline");
  });
});

describe("run", () => {
  it("requires --mock", async () => {
    const c = capture();
    expect(await run(["run", taskPath, "--agents", agentsPath], c.io)).toBe(2);
    expect(c.err.join("\n")).toContain("--mock");
  });

  it("orchestrates offline and writes the run to a file", async () => {
    const runPath = join(dir, "run.json");
    const c = capture();
    expect(await run(["run", taskPath, "--agents", agentsPath, "--mock", "--out", runPath], c.io)).toBe(0);
    expect(c.out.join("\n")).toContain("topology pipeline");
    const saved = JSON.parse(readFileSync(runPath, "utf8"));
    expect(saved.nodes).toHaveLength(3);
  });

  it("returns code 30 when the budget is exceeded", async () => {
    const c = capture();
    expect(
      await run(["run", taskPath, "--agents", agentsPath, "--mock", "--budget", "0.0000001"], c.io),
    ).toBe(30);
    expect(c.err.join("\n")).toContain("BUDGET_EXCEEDED");
  });
});

describe("graph", () => {
  it("renders a saved run to DOT, Mermaid, and JSON", async () => {
    const runPath = join(dir, "run-graph.json");
    await run(["run", taskPath, "--agents", agentsPath, "--mock", "--out", runPath], capture().io);

    const dot = capture();
    expect(await run(["graph", runPath], dot.io)).toBe(0);
    expect(dot.out.join("\n")).toContain("digraph coryphaeus");

    const mermaid = capture();
    expect(await run(["graph", runPath, "--format", "mermaid"], mermaid.io)).toBe(0);
    expect(mermaid.out.join("\n")).toContain("flowchart LR");

    const json = capture();
    expect(await run(["graph", runPath, "--format", "json"], json.io)).toBe(0);
    expect(JSON.parse(json.out.join("\n")).nodes).toHaveLength(3);
  });
});

describe("audit-verify", () => {
  it("verifies a valid chain and flags a broken one", async () => {
    const chain = new AuditChain();
    await chain.append({ topology: "single" });
    await chain.append({ topology: "pipeline" });
    const chainPath = join(dir, "chain.json");
    writeFileSync(chainPath, JSON.stringify(chain.toArray()));

    const ok = capture();
    expect(await run(["audit-verify", chainPath], ok.io)).toBe(0);
    expect(ok.out.join("\n")).toContain("valid");

    const entries = chain.toArray();
    entries[1] = { ...entries[1], payload: { topology: "parallel" } } as (typeof entries)[number];
    const brokenPath = join(dir, "broken.json");
    writeFileSync(brokenPath, JSON.stringify(entries));
    const broken = capture();
    expect(await run(["audit-verify", brokenPath], broken.io)).toBe(20);
    expect(broken.out.join("\n")).toContain("BROKEN");
  });
});
