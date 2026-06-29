// Budget forecast and enforcement: unpredictable cost is one of the four dated Fugu weaknesses. Coryphaeus
// forecasts the dollar cost of an arrangement before any model is called, and enforces a hard ceiling that
// throws BUDGET_EXCEEDED before a step that would breach it is ever dispatched.
//
// Run against the built artifact: node examples/budget-forecast.mjs

import { Coryphaeus, createEchoClient, defineAgent } from "../dist/index.js";

const pool = [
  defineAgent({ id: "planner", provider: "openai", model: "o-planner", roles: ["thinker"], quality: 0.9, cost: { inputPerMTok: 5, outputPerMTok: 15 } }),
  defineAgent({ id: "builder", provider: "anthropic", model: "claude-builder", roles: ["worker"], quality: 0.82, cost: { inputPerMTok: 3, outputPerMTok: 15 } }),
  defineAgent({ id: "checker", provider: "google", model: "gemini-checker", roles: ["verifier"], quality: 0.86, cost: { inputPerMTok: 1, outputPerMTok: 5 } }),
];

const coryphaeus = new Coryphaeus({ client: createEchoClient(), agents: pool });
const task = { input: "y".repeat(320) };

const forecast = coryphaeus.forecast(task);

console.log("Coryphaeus budget forecast");
console.log("==========================");
console.log(`topology      : ${forecast.arrangement.topology}`);
console.log(`forecast total: ${forecast.estimatedCostUsd.toFixed(6)} USD`);
for (const step of forecast.perStep) {
  console.log(`  ${step.role.padEnd(8)} ${step.agent.padEnd(8)} ~ ${step.estimatedCostUsd.toFixed(6)} USD`);
}

// A generous ceiling lets the run complete; the actual cost is reported.
const ok = await coryphaeus.run(task, { budgetUsd: forecast.estimatedCostUsd * 2 });
console.log(`\nran within budget, actual cost ${ok.cost.costUsd.toFixed(6)} USD across ${ok.nodes.length} step(s)`);

// A tight ceiling trips the guard before the first dispatch.
try {
  await coryphaeus.run(task, { budgetUsd: forecast.estimatedCostUsd / 100 });
} catch (error) {
  console.log(`\nenforced ceiling: ${error.code} (${error.message})`);
}
