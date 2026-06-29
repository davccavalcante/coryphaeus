// Orchestration graph: compose a heterogeneous pool as a coordinated team and read the whole arrangement off an
// auditable graph. The Regent picks a pipeline for a medium-complexity task, the Thinker plans, the Worker
// executes, the Verifier checks, and every decision, role, model, and per-step cost is a field you can inspect.
// Where Fugu hides the routing, Coryphaeus hands you the receipt.
//
// Run against the built artifact: node examples/orchestration-graph.mjs

import { Coryphaeus, createEchoClient, defineAgent, renderDot } from "../dist/index.js";

const pool = [
  defineAgent({ id: "planner", provider: "openai", model: "o-planner", roles: ["thinker"], quality: 0.9, cost: { inputPerMTok: 5, outputPerMTok: 15 } }),
  defineAgent({ id: "builder", provider: "anthropic", model: "claude-builder", roles: ["worker"], quality: 0.82, cost: { inputPerMTok: 3, outputPerMTok: 15 } }),
  defineAgent({ id: "checker", provider: "google", model: "gemini-checker", roles: ["verifier"], quality: 0.86, cost: { inputPerMTok: 1, outputPerMTok: 5 } }),
];

// The injected client is where a real deployment would call a provider; here a deterministic offline client
// lets the example run with no keys and no network.
const coryphaeus = new Coryphaeus({ client: createEchoClient(), agents: pool });

const task = {
  input:
    "Draft a migration plan to move a payments service from a single Postgres instance to a horizontally sharded cluster. Cover the schema changes, an online backfill strategy with zero downtime, a consistency check across shards, a staged cutover, and a tested rollback path for each phase.",
};

const result = await coryphaeus.run(task, { runId: "demo-graph" });

console.log("Coryphaeus orchestration graph");
console.log("==============================");
console.log(`topology   : ${result.topology}`);
console.log(`rationale  : ${result.arrangement.rationale}`);
console.log(`final node : ${result.provenance.finalNode}`);
console.log(`cost       : ${result.cost.costUsd.toFixed(6)} USD (${result.cost.inputTokens} in, ${result.cost.outputTokens} out)`);
console.log("\nnodes:");
for (const node of result.nodes) {
  console.log(`  ${node.id} ${node.role.padEnd(8)} ${node.model.padEnd(16)} ${node.costUsd.toFixed(6)} USD`);
}
console.log("\nedges:");
for (const edge of result.edges) {
  console.log(`  ${edge.from} -> ${edge.to}`);
}
console.log("\nprovenance contributors:", result.provenance.contributors.join(", "));
console.log("\nGraphviz DOT (paste into any DOT renderer):");
console.log(renderDot(result));
