// Composition benchmark. Does composing several agents actually beat calling one? This harness answers it with
// measured, reproducible numbers, run end to end through the built orchestrator (the real Regent, topology
// executor, graph, and synthesis), under a CONTROLLED error model with known ground truth. It is a mechanism
// demonstration, not an LLM quality benchmark: the agents are deterministic mocks with declared error profiles,
// so the result isolates exactly what the orchestration topology contributes, and nothing is invented.
//
// Three regimes, each over a fixed seed:
//   1. Parallel majority, independent errors    -> composition wins (the Condorcet effect).
//   2. Parallel majority, correlated errors      -> the win mostly vanishes (the honest limit).
//   3. Pipeline with a verifier of recall r      -> error falls by about r times the worker error rate.
//
// Run against the built artifact: pnpm run build && node benchmarks/composition-benchmark.mjs

import { Coryphaeus, createRegent, defineAgent } from "../dist/index.js";

// --- a tiny deterministic RNG so every run reproduces exactly (Date.now / Math.random are not used) ---
function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const LABELS = ["A", "B", "C", "D"];
const TASKS = 4000;

function wrongLabel(truth, r) {
  const others = LABELS.filter((l) => l !== truth);
  return others[Math.floor(r() * others.length)];
}

function majority(labels) {
  const counts = new Map();
  for (const label of labels) {
    counts.set(label, (counts.get(label) ?? 0) + 1);
  }
  let best = labels[0];
  let bestCount = -1;
  for (const [label, count] of counts) {
    if (count > bestCount) {
      best = label;
      bestCount = count;
    }
  }
  return best;
}

// Build the per-task, per-agent outcome tables for a regime, then a client that just reads them back.
function buildWorld({ seed, workers, workerAccuracy, correlated }) {
  const r = mulberry32(seed);
  const truth = [];
  const label = []; // label[i][workerId] = the answer that worker gives on task i
  for (let i = 0; i < TASKS; i++) {
    const t = LABELS[Math.floor(r() * LABELS.length)];
    truth.push(t);
    const row = {};
    if (correlated) {
      // Shared difficulty: on a hard task every worker tends to miss together, so errors are not independent.
      const hard = r() > workerAccuracy;
      for (const w of workers) {
        row[w] = hard ? wrongLabel(t, r) : t;
      }
    } else {
      // Independent errors: each worker draws its own correctness.
      for (const w of workers) {
        row[w] = r() < workerAccuracy ? t : wrongLabel(t, r);
      }
    }
    label.push(row);
  }
  return { truth, label };
}

function clientFor(world, { verifierRecall } = {}) {
  const rv = mulberry32(99); // separate stream for verifier detection draws
  return {
    invoke(invocation) {
      const i = Number(invocation.task);
      if (invocation.role === "worker") {
        return Promise.resolve({ content: world.label[i][invocation.agent.id], inputTokens: 1, outputTokens: 1 });
      }
      // verifier: in a parallel arrangement it synthesizes by majority over the worker answers; in a pipeline it
      // tries to catch a single worker's error with the modeled recall and corrects it to ground truth.
      const priors = invocation.priorContributions.map((c) => c.content);
      if (priors.length > 1) {
        return Promise.resolve({ content: majority(priors), inputTokens: 1, outputTokens: 1 });
      }
      const workerAnswer = priors[0];
      const caught = workerAnswer !== world.truth[i] && rv() < (verifierRecall ?? 0);
      return Promise.resolve({ content: caught ? world.truth[i] : workerAnswer, inputTokens: 1, outputTokens: 1 });
    },
  };
}

async function accuracy(coryphaeus, truth) {
  let correct = 0;
  for (let i = 0; i < TASKS; i++) {
    const result = await coryphaeus.run({ input: String(i) }, { runId: `t-${i}` });
    if (result.output === truth[i]) {
      correct++;
    }
  }
  return correct / TASKS;
}

function pct(x) {
  return `${(x * 100).toFixed(1)}%`;
}

console.log("Coryphaeus composition benchmark");
console.log("================================");
console.log(`Controlled error model, ${TASKS} tasks per regime, deterministic seed. Mechanism demonstration, not an LLM quality claim.\n`);

const workerIds = ["w1", "w2", "w3", "w4", "w5"];
const workers = workerIds.map((id) =>
  defineAgent({ id, provider: "mock", model: `worker-${id}`, roles: ["worker"], cost: { inputPerMTok: 1, outputPerMTok: 1 } }),
);
const verifier = defineAgent({ id: "v1", provider: "mock", model: "verifier", roles: ["verifier"], cost: { inputPerMTok: 1, outputPerMTok: 1 } });

// --- Regime 1: parallel majority, independent errors (Condorcet) ---
{
  const p = 0.6;
  const world = buildWorld({ seed: 1, workers: workerIds, workerAccuracy: p, correlated: false });
  const client = clientFor(world);
  const single = new Coryphaeus({ client, agents: [workers[0]], regent: createRegent({ forceTopology: "single" }) });
  const parallel = new Coryphaeus({ client, agents: [...workers, verifier], regent: createRegent({ forceTopology: "parallel", maxParallelWorkers: 5 }) });
  const a1 = await accuracy(single, world.truth);
  const a5 = await accuracy(parallel, world.truth);
  console.log("Regime 1, parallel majority, INDEPENDENT errors");
  console.log(`  single worker (p=${p})        : ${pct(a1)} accurate`);
  console.log(`  5-worker majority via synthesis: ${pct(a5)} accurate`);
  console.log(`  error reduced from ${pct(1 - a1)} to ${pct(1 - a5)}, a ${pct(1 - (1 - a5) / (1 - a1))} cut\n`);
}

// --- Regime 2: parallel majority, correlated errors (the honest limit) ---
{
  const p = 0.6;
  const world = buildWorld({ seed: 1, workers: workerIds, workerAccuracy: p, correlated: true });
  const client = clientFor(world);
  const single = new Coryphaeus({ client, agents: [workers[0]], regent: createRegent({ forceTopology: "single" }) });
  const parallel = new Coryphaeus({ client, agents: [...workers, verifier], regent: createRegent({ forceTopology: "parallel", maxParallelWorkers: 5 }) });
  const a1 = await accuracy(single, world.truth);
  const a5 = await accuracy(parallel, world.truth);
  console.log("Regime 2, parallel majority, CORRELATED errors (honest limit)");
  console.log(`  single worker (p=${p})        : ${pct(a1)} accurate`);
  console.log(`  5-worker majority via synthesis: ${pct(a5)} accurate`);
  console.log("  when workers fail together, majority adds little; composition is not a free lunch\n");
}

// --- Regime 3: pipeline with a verifier of known recall ---
{
  const p = 0.6;
  const recall = 0.5;
  const world = buildWorld({ seed: 7, workers: ["w1"], workerAccuracy: p, correlated: false });
  const client = clientFor(world, { verifierRecall: recall });
  const single = new Coryphaeus({ client, agents: [workers[0]], regent: createRegent({ forceTopology: "single" }) });
  const pipeline = new Coryphaeus({ client, agents: [workers[0], verifier], regent: createRegent({ forceTopology: "pipeline" }) });
  const a1 = await accuracy(single, world.truth);
  const ap = await accuracy(pipeline, world.truth);
  console.log("Regime 3, pipeline Worker then Verifier");
  console.log(`  single worker (p=${p})        : ${pct(a1)} accurate`);
  console.log(`  worker then verifier (recall ${recall}): ${pct(ap)} accurate`);
  console.log(`  the verifier recovers about recall times the worker error rate\n`);
}

console.log("Every number above is produced by running the built orchestrator over the controlled model. Reproduce with the same command.");
