// Auditable trail: seal each orchestration run into a tamper-evident, hash-chained log. This is the compliance
// evidence that records which agents were composed, in what arrangement, at what cost, and proves the record was
// not altered. The chain uses the Web Crypto API, so it runs unchanged on the edge and in the browser.
//
// Run against the built artifact: node examples/auditable-trail.mjs

import { AuditChain, Coryphaeus, createEchoClient, defineAgent, verifyChain } from "../dist/index.js";

const pool = [
  defineAgent({ id: "planner", provider: "openai", model: "o-planner", roles: ["thinker"], quality: 0.9, cost: { inputPerMTok: 5, outputPerMTok: 15 } }),
  defineAgent({ id: "builder", provider: "anthropic", model: "claude-builder", roles: ["worker"], quality: 0.82, cost: { inputPerMTok: 3, outputPerMTok: 15 } }),
  defineAgent({ id: "checker", provider: "google", model: "gemini-checker", roles: ["verifier"], quality: 0.86, cost: { inputPerMTok: 1, outputPerMTok: 5 } }),
];

const coryphaeus = new Coryphaeus({ client: createEchoClient(), agents: pool });
const chain = new AuditChain();

// Seal three runs into the same chain.
await coryphaeus.run({ input: "Summarize the incident." }, { runId: "run-1", chain, timestamp: "2026-06-29T10:00:00Z" });
await coryphaeus.run({ input: "x".repeat(320) }, { runId: "run-2", chain, timestamp: "2026-06-29T10:05:00Z" });
await coryphaeus.run({ input: "Triage the alert." }, { runId: "run-3", chain, timestamp: "2026-06-29T10:09:00Z" });

console.log("Coryphaeus auditable trail");
console.log("==========================");
console.log(`sealed runs: ${chain.length}`);
for (const entry of chain.toArray()) {
  console.log(`  entry ${entry.index} (${entry.timestamp}) topology=${entry.payload.topology} cost=${entry.payload.cost.costUsd.toFixed(6)} USD`);
}

const verified = await verifyChain(chain.toArray());
console.log(`\nintact chain verifies: ${verified.valid}`);

// Tamper with a sealed run's recorded cost and watch verification break at exactly that entry.
const entries = chain.toArray();
entries[1] = { ...entries[1], payload: { ...entries[1].payload, cost: { ...entries[1].payload.cost, costUsd: 0 } } };
const tampered = await verifyChain(entries);
console.log(`after tampering with entry 1: valid=${tampered.valid}, brokenAt=${tampered.brokenAt}`);
