// The public surface of Coryphaeus. This barrel re-exports the orchestration core: the Coryphaeus facade, the
// Regent, the roles, the topologies, the budget, the synthesis, the auditable graph, the hash-chained audit
// trail, and the adoption adapters. It is node-free, so it imports unchanged on the edge and in the browser. The
// only entry that touches a Node built-in is `@takk/coryphaeus/node`; the disk-free mirror is `./edge`.

export * from "./adapter/index.js";
export * from "./agent/index.js";
export * from "./audit/index.js";
export * from "./budget/index.js";
export * from "./canonical.js";
export * from "./errors.js";
export * from "./graph/index.js";
export * from "./orchestrator/index.js";
export * from "./regent/index.js";
export * from "./roles/index.js";
export * from "./synthesis/index.js";
export * from "./topology/index.js";
export * from "./types.js";
