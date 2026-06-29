// Distribution smoke test. Exercises the compiled ESM and CJS artifacts, a few subpath exports, a real
// orchestration end to end, the auditable graph, the hash-chained audit trail, and the compiled CLI spawned as a
// single Node process (never the tsx wrapper, whose signal forwarding masks exit codes). Run after
// `pnpm run build`. Every check throws on failure so the script exits non-zero in CI.

import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);

function assert(condition, message) {
  if (!condition) {
    throw new Error(`smoke:dist assertion failed: ${message}`);
  }
}

// --- ESM imports from the built dist via the package self-reference (resolves through exports) ---
const { Coryphaeus, defineAgent, createEchoClient } = await import("@takk/coryphaeus");
const { HeuristicRegent } = await import("@takk/coryphaeus/regent");
const { renderDot, renderMermaid } = await import("@takk/coryphaeus/graph");
const { AuditChain, verifyChain } = await import("@takk/coryphaeus/audit");
const { createOrchestrateTool } = await import("@takk/coryphaeus/adapter");
const edge = await import("@takk/coryphaeus/edge");

assert(typeof Coryphaeus === "function", "Coryphaeus is exported from the barrel");
assert(typeof HeuristicRegent === "function", "HeuristicRegent is exported from ./regent");
assert(typeof renderDot === "function", "renderDot is exported from ./graph");
assert(typeof edge.Coryphaeus === "function", "edge barrel re-exports Coryphaeus");

// --- a small heterogeneous pool, treated as black boxes ---
const thinker = defineAgent({
  id: "thinker",
  provider: "openai",
  model: "o-think",
  roles: ["thinker"],
  quality: 0.9,
  cost: { inputPerMTok: 5, outputPerMTok: 15 },
});
const worker = defineAgent({
  id: "worker",
  provider: "anthropic",
  model: "claude-work",
  roles: ["worker"],
  quality: 0.8,
  cost: { inputPerMTok: 3, outputPerMTok: 15 },
});
const verifier = defineAgent({
  id: "verifier",
  provider: "google",
  model: "gemini-verify",
  roles: ["verifier"],
  quality: 0.85,
  cost: { inputPerMTok: 1, outputPerMTok: 5 },
});

const coryphaeus = new Coryphaeus({ client: createEchoClient(), agents: [thinker, worker, verifier] });

// --- forecast before running ---
const forecast = coryphaeus.forecast({ input: "x".repeat(300) });
assert(forecast.arrangement.topology === "pipeline", "a medium task plans a pipeline");
assert(forecast.estimatedCostUsd > 0, "forecast estimates a positive cost");

// --- run a pipeline end to end and inspect the auditable graph ---
const chain = new AuditChain();
const run = await coryphaeus.run({ input: "x".repeat(300) }, { runId: "smoke-run", chain });
assert(run.run === "smoke-run", "the run id is honored");
assert(run.topology === "pipeline", "the run used the pipeline topology");
assert(run.nodes.length === 3, "the pipeline produced three nodes");
assert(run.edges.length === 2, "the pipeline produced two edges");
assert(run.provenance.contributors.length === 3, "provenance covers all three contributors");
assert(run.cost.costUsd > 0, "the run reports a positive cost");
assert(renderDot(run).includes("digraph coryphaeus"), "the graph renders to DOT");
assert(renderMermaid(run).startsWith("flowchart LR"), "the graph renders to Mermaid");

// --- the audit chain sealed the run and verifies ---
assert(chain.length === 1, "the run was sealed into the audit chain");
const verified = await verifyChain(chain.toArray());
assert(verified.valid === true, "the sealed run verifies");

// --- a fast hard task escalates a cascade, stopping on confidence ---
const cascadeClient = createEchoClient({ confidence: (inv) => (inv.agent.id === "cheap" ? 0.2 : 0.95) });
const cheap = defineAgent({
  id: "cheap",
  provider: "local",
  model: "small",
  roles: ["worker"],
  quality: 0.4,
  cost: { inputPerMTok: 0.1, outputPerMTok: 0.3 },
});
const strong = defineAgent({
  id: "strong",
  provider: "anthropic",
  model: "opus",
  roles: ["worker"],
  quality: 0.95,
  cost: { inputPerMTok: 15, outputPerMTok: 75 },
});
const cascade = new Coryphaeus({ client: cascadeClient, agents: [cheap, strong], cascadeThreshold: 0.7 });
const cascadeRun = await cascade.run({ input: "x".repeat(900), latencyMode: "fast" });
assert(cascadeRun.topology === "cascade", "a fast hard task plans a cascade");
assert(cascadeRun.nodes.length === 2, "the cascade escalated past the cheap tier");

// --- the orchestrate tool runs the orchestrator from raw input ---
const tool = createOrchestrateTool(coryphaeus, { runId: "tool-run" });
const toolResult = await tool.handler({ task: "Short ask." });
assert(toolResult.topology === "single", "the tool orchestrates a short task as a single worker");

// --- CJS require path ---
const cjs = require("@takk/coryphaeus");
assert(typeof cjs.Coryphaeus === "function", "CJS require exposes Coryphaeus");

// --- compiled CLI spawned as a single Node process ---
const help = execFileSync(process.execPath, ["dist/cli/index.js", "--help"], { encoding: "utf8" });
assert(help.includes("coryphaeus"), "CLI --help mentions the binary name");
const version = execFileSync(process.execPath, ["dist/cli/index.js", "--version"], {
  encoding: "utf8",
}).trim();
assert(version === "1.0.0", "CLI --version prints 1.0.0");

console.log("smoke:dist OK");
