// Cascade escalation: try the cheapest capable agent first and escalate to a stronger one only when a tier is
// not confident enough. This is the cost-aware answer to a hard task under a fast latency budget. The injected
// client reports a low confidence for the cheap tier and a high one for the strong tier, so the cascade stops as
// soon as it is confident, and the agent graph records exactly how far it had to climb.
//
// Run against the built artifact: node examples/cascade-escalation.mjs

import { Coryphaeus, defineAgent } from "../dist/index.js";

// A client whose confidence depends on the agent: the small local model is unsure, the frontier model is sure.
const confidenceByAgent = { "local-small": 0.35, "mid-tier": 0.55, frontier: 0.92 };
const client = {
  invoke(invocation) {
    const firstLine = invocation.task.split(/\r?\n/, 1)[0] ?? "";
    return Promise.resolve({
      content: `[${invocation.agent.model}] ${firstLine.slice(0, 60)}`,
      inputTokens: 400,
      outputTokens: 220,
      cachedTokens: 0,
      confidence: confidenceByAgent[invocation.agent.id] ?? 1,
    });
  },
};

const pool = [
  defineAgent({ id: "local-small", provider: "local", model: "small-3b", roles: ["worker"], quality: 0.4, cost: { inputPerMTok: 0.1, outputPerMTok: 0.3 } }),
  defineAgent({ id: "mid-tier", provider: "openai", model: "gpt-mid", roles: ["worker"], quality: 0.7, cost: { inputPerMTok: 2, outputPerMTok: 8 } }),
  defineAgent({ id: "frontier", provider: "anthropic", model: "opus-frontier", roles: ["worker"], quality: 0.95, cost: { inputPerMTok: 15, outputPerMTok: 75 } }),
];

const coryphaeus = new Coryphaeus({ client, agents: pool, cascadeThreshold: 0.7 });
const task = { input: "z".repeat(900), latencyMode: "fast" };

const result = await coryphaeus.run(task, { runId: "demo-cascade" });

console.log("Coryphaeus cascade escalation");
console.log("=============================");
console.log(`topology  : ${result.topology}`);
console.log(`tiers run : ${result.nodes.length} of ${pool.length} (cheapest first, stop on confidence >= 0.7)`);
console.log(`cost      : ${result.cost.costUsd.toFixed(6)} USD`);
console.log("\nescalation chain:");
for (const node of result.nodes) {
  console.log(`  ${node.id} ${node.model.padEnd(16)} ${node.costUsd.toFixed(6)} USD`);
}
console.log(`\nfinal answer from ${result.provenance.finalNode}: ${result.output}`);
