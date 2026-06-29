# @takk/coryphaeus - Technical Specification

**Version:** 1.0.0
**Status:** Stable
**License:** Apache-2.0

This document is the binding contract between `@takk/coryphaeus` and its consumers. Behavior described here is covered by SemVer: breaking changes require a major version bump and a deprecation cycle (see [SEMVER POLICY](#52-semver-policy)).

---

## 1. Purpose

Coryphaeus is a universal, zero-runtime-dependency library and CLI that composes several frontier models as one coordinated team, treating each model as a black box, so that a task is answered by the right agents in the right roles under a coordination topology you can inspect, on infrastructure you control. It does this by, transparently:

- **Registering** any model from any provider as an agent: an id, a provider, a model, the roles it may play, and a cost profile.
- **Deciding** an arrangement per task with a pluggable Regent: which agents to activate, the role each plays, the topology, and the budget, with a plain-language rationale.
- **Executing** the arrangement through an injectable client over one of four topologies, single, pipeline, parallel, or cascade, threading context between agents as the topology dictates.
- **Governing** verification and synthesis, so a parallel debate ends in a governed synthesizer with provenance.
- **Forecasting** and **enforcing** cost, raising a typed `BUDGET_EXCEEDED` before a step that would breach the ceiling is dispatched.
- **Emitting** every run as an auditable agent graph, a node per invocation and an edge per dependency, renderable to JSON, DOT, or Mermaid.
- **Proving** the composition with a tamper-evident hash-chained audit log.

It is library-shaped, not service-shaped. There is no central server, no SaaS dependency, no SDK lock-in. The core never speaks a provider API; it is orchestration logic over an injectable client, which keeps it node-free and runnable in Node, edge runtimes, and the browser. It is the open behavioral composition layer for Massive Intelligence (IM) systems.

---

## 2. Public surface

### 2.1 Entry points

The package ships twelve functional subpath exports plus `./package.json`, each with separate `import` (ESM) and `require` (CJS) conditions and matching `.d.ts` / `.d.cts` files:

| Subpath | Use |
|---|---|
| `.` | The full toolkit barrel: the orchestrator, the Regent, roles, topologies, budget, synthesis, the graph, audit, the adapters, and all types |
| `./orchestrator` | `Coryphaeus`, `CoryphaeusConfig`, `RunOptions`, `ForecastResult`, `CoryphaeusSnapshot`, the facade |
| `./regent` | `RegentStrategy`, `HeuristicRegent`, `createRegent`, `estimateComplexity`, `HeuristicRegentOptions`, `ComplexityThresholds` |
| `./roles` | `ROLES`, `ROLE_SCAFFOLDS`, `roleLabel`, `roleScaffold`, `composeSystem`, `canPlay`, `assertRole` |
| `./topology` | `executeArrangement`, `ExecutionContext`, `ExecutionResult`, the single, pipeline, parallel, and cascade executors |
| `./agent` | `defineAgent`, `agentId`, `nodeId`, `runId`, `qualityOf`, `costRank`, `AgentRegistry`, `createEchoClient` |
| `./graph` | `AgentGraph`, `renderDot`, `renderMermaid`, `provenanceOf`, `GraphView` |
| `./budget` | `estimateTokens`, `costOf`, `emptyTally`, `addToTally`, `BudgetTracker`, `ZERO_COST`, `TokenEstimate`, `EstimateOptions` |
| `./synthesis` | `SYNTHESIS_SCAFFOLD`, `composeSynthesisSystem`, `governedSynthesis` |
| `./adapter` | `agentClientFromChat`, `agentClientFromVercel`, `createOrchestrateTool`, `describeOrchestrateTool`, `parseOrchestrateInput`, `toAdapterRequest`, `toJsonSafe`, `ORCHESTRATE_TOOL_NAME` |
| `./audit` | `AuditChain`, `verifyChain`, `sha256Hex`, `GENESIS_HASH`, an append-only SHA-256 hash chain over Web Crypto |
| `./node` | `loadAgents`, `loadTask`, `loadRun`, `readJsonFile`, JSON loaders (the only Node-only entry) |
| `./edge` | The node-free core, re-exported for edge runtimes and the browser |
| `./package.json` | Manifest access for tooling |

A `coryphaeus` binary is exposed via `package.json#bin -> ./dist/cli/index.js`.

### 2.2 Core API

#### `class Coryphaeus`

The orchestrator facade. Construct it with a client and a pool, then plan, forecast, or run.

```ts
interface CoryphaeusConfig {
  client: AgentClient;                       // the injected model caller; required
  agents?: readonly AgentDescriptor[];       // the initial pool
  regent?: RegentStrategy;                    // defaults to the heuristic regent
  cascadeThreshold?: number;                  // confidence at or above which a cascade stops; default 0.7
  defaultBudgetUsd?: number;                  // a hard USD ceiling applied to every run unless overridden
  roleOverrides?: Partial<Record<Role, string>>;
  synthesisOverride?: string;
  estimateOptions?: EstimateOptions;
}

class Coryphaeus {
  constructor(config: CoryphaeusConfig);
  register(agent: AgentDescriptor): this;
  registerAll(agents: readonly AgentDescriptor[]): this;
  unregister(id: AgentId): boolean;
  agents(): readonly AgentDescriptor[];
  plan(task: Task): Arrangement;             // the regent's decision, no execution
  forecast(task: Task): ForecastResult;      // priced before any model call
  run(task: Task, options?: RunOptions): Promise<RunResult>;
  snapshot(): CoryphaeusSnapshot;
  static fromSnapshot(snapshot: CoryphaeusSnapshot, deps: { client: AgentClient; regent?: RegentStrategy }): Coryphaeus;
}

interface RunOptions {
  runId?: string;          // a fixed run id; defaults to a random UUID
  budgetUsd?: number;      // a USD ceiling for this run; overrides the arrangement and config default
  chain?: AuditChain;      // an audit chain to seal this run into
  timestamp?: string;      // a timestamp recorded on the sealed entry
}
```

#### `interface RegentStrategy`

The coordinator seam. A learned regent slots in here unchanged.

```ts
interface RegentStrategy {
  decide(task: Task, agents: readonly AgentDescriptor[]): Arrangement;
}

class HeuristicRegent implements RegentStrategy {
  constructor(options?: HeuristicRegentOptions);
  decide(task: Task, agents: readonly AgentDescriptor[]): Arrangement;
}

function createRegent(options?: HeuristicRegentOptions): RegentStrategy;
```

- `decide` estimates complexity, reads the latency preference, selects a topology, casts agents into roles, and returns an `Arrangement` with a rationale.
- `HeuristicRegentOptions` carries `forceTopology`, `maxParallelWorkers` (default 3), `maxCascadeTiers` (default 4), `complexityThresholds`, and `defaultBudgetUsd`.

#### `function defineAgent`

```ts
function defineAgent(input: {
  id: string;
  provider: string;
  model: string;
  roles?: readonly Role[];   // if omitted, any role
  cost?: CostProfile;
  quality?: number;          // in (0, 1]; default 0.5
}): AgentDescriptor;         // validated and frozen
```

### 2.3 Tasks, agents, arrangements, and the run result

```ts
type Role = "thinker" | "worker" | "verifier";
type TopologyKind = "single" | "pipeline" | "parallel" | "cascade";
type Complexity = "low" | "medium" | "high";
type LatencyMode = "fast" | "deep";

interface CostProfile { readonly inputPerMTok: number; readonly outputPerMTok: number; readonly cachedPerMTok?: number; }

interface AgentDescriptor {
  readonly id: AgentId; readonly provider: string; readonly model: string;
  readonly roles?: readonly Role[]; readonly cost?: CostProfile; readonly quality?: number;
}

interface Task { readonly input: string; readonly system?: string; readonly complexity?: Complexity; readonly latencyMode?: LatencyMode; }

interface AgentInvocation {
  readonly agent: AgentDescriptor; readonly role: Role; readonly task: string;
  readonly system: string; readonly priorContributions: readonly AgentContribution[];
}

interface AgentResult { readonly content: string; readonly inputTokens?: number; readonly outputTokens?: number; readonly cachedTokens?: number; readonly confidence?: number; }

interface AgentClient { invoke(invocation: AgentInvocation): Promise<AgentResult>; }

interface Arrangement {
  readonly topology: TopologyKind;
  readonly steps: readonly { readonly agent: AgentId; readonly role: Role }[];
  readonly budgetUsd?: number;
  readonly rationale: string;
}

interface GraphNode {
  readonly id: NodeId; readonly agent: AgentId; readonly role: Role; readonly model: string;
  readonly input: string; readonly output: string;
  readonly inputTokens: number; readonly outputTokens: number; readonly cachedTokens: number; readonly costUsd: number;
}
interface GraphEdge { readonly from: NodeId; readonly to: NodeId; }
interface CostTally { readonly inputTokens: number; readonly outputTokens: number; readonly cachedTokens: number; readonly costUsd: number; }
interface Provenance { readonly finalNode: NodeId; readonly contributors: readonly NodeId[]; }

interface RunResult {
  readonly run: RunId; readonly output: string; readonly topology: TopologyKind; readonly arrangement: Arrangement;
  readonly nodes: readonly GraphNode[]; readonly edges: readonly GraphEdge[];
  readonly cost: CostTally; readonly provenance: Provenance;
}
```

`AgentId`, `RunId`, and `NodeId` are branded strings: distinct at the type level, plain strings at runtime.

### 2.4 Error model

A single error type carries a stable, machine-readable code. Callers branch on `error.code`, never on message text.

```
Error
 └─ CoryphaeusError  { code: CoryphaeusErrorCode }
```

| Code | Raised when |
|---|---|
| `INVALID_CONFIG` | A malformed option (a client without `invoke`, a cascade threshold outside [0, 1], a bad budget) |
| `INVALID_AGENT` | An unknown agent id, or a descriptor with a bad provider, model, quality, or cost |
| `INVALID_TASK` | A task with an empty input or a malformed hint |
| `INVALID_ROLE` | A value that is not one of thinker, worker, verifier |
| `INVALID_TOPOLOGY` | An unknown topology kind |
| `INVALID_ARRANGEMENT` | A pool that cannot satisfy the topology (no worker, fewer than two workers for fan-out) |
| `BUDGET_EXCEEDED` | A forecast step would breach the run's USD ceiling |
| `INVALID_STATE` | An operation invalid for the current orchestration state |
| `INVALID_SNAPSHOT` | A malformed snapshot, run file, or audit-chain file |
| `NUMERIC` | A non-finite computed cost |

### 2.5 Audit events

Each entry has `index`, an optional `timestamp`, a `payload`, a `previousHash`, and a `hash`. `AuditChain.append(payload, meta?)` chains a SHA-256 hash over the canonicalized record; `toArray()` returns the entries in order; `verifyChain(entries)` recomputes the chain and returns `{ valid, brokenAt? }`, the index of the first broken entry when invalid. `GENESIS_HASH` is the 64-zero hash preceding the first entry. The seal is an integrity seal, not a digital signature: it proves a log was not altered after sealing, not who produced it. The log is tamper-evident, meaning alteration is detectable, not unalterable.

---

## 3. Architecture

```
+-------------------------------------------------+
| Caller code                                     |
| const c = new Coryphaeus({ client, agents })    |
| const result = await c.run({ input })           |
+-----------------------+-------------------------+
                        | task
                        v
+-------------------------------------------------+
| Coryphaeus facade (orchestrator)                |
| - Regent decides the arrangement (regent)       |
| - Topology executor runs it (topology)          |
|     single / pipeline / parallel / cascade      |
| - each agent invoked via the injected client    |
| - BudgetTracker forecasts + enforces (budget)   |
| - governed synthesis with provenance (synthesis)|
| - every call recorded as a node (graph)         |
| - optional hash-chain seal (audit)              |
+-----------------------+-------------------------+
                        | RunResult (answer + graph + cost + provenance)
                        v
                  Caller continues
```

### 3.1 The Regent

`./regent` decides the arrangement. The 1.0 `HeuristicRegent` estimates complexity from input length (`estimateComplexity`, thresholds configurable), reads the latency mode, and selects a topology: `fast` favors a single worker, escalating to a cascade only for a hard task with two or more workers; `deep` maps low to single, medium to pipeline, and high to parallel when two or more workers exist. It casts the highest-quality capable agent into each role, preferring distinct agents, and explains the choice in the arrangement's `rationale`. The Regent is a seam: a learned strategy (policies via bandits) is a later release behind the same `RegentStrategy` interface, with no change to the executor.

### 3.2 Topologies

`./topology` runs an arrangement through the injected client. **Single** invokes one worker. **Pipeline** runs steps in order, threading each contribution forward so the Worker sees the Thinker's plan and the Verifier sees the Worker's draft; the last node is the answer. **Parallel** dispatches independent workers concurrently and hands their contributions to a governed synthesizer (the last step), with an edge from each worker to the synthesizer. **Cascade** orders workers cheapest first and invokes them in turn, stopping once a tier reports `confidence` at or above the threshold, escalating with the prior attempt as context otherwise. Every invocation is priced against the agent's cost profile and recorded as a graph node.

### 3.3 Budget

`./budget` owns the token-and-dollar arithmetic. `estimateTokens` maps text to a token split by a chars-per-token heuristic; `costOf` prices a split against a `CostProfile` (a cached rate defaults to the input rate). `BudgetTracker` holds a running ledger with an optional hard ceiling: before each dispatch the orchestrator forecasts the step and `assertCanAfford` raises `BUDGET_EXCEEDED` if committing it would breach the ceiling, so a breaching call is never made. A parallel arrangement reserves every worker's forecast against the ledger before dispatching them concurrently.

### 3.4 Roles

`./roles` defines Thinker, Worker, and Verifier and their system scaffolds. `composeSystem` prepends the role scaffold to the task's own system instruction; `roleScaffold` accepts per-role overrides, so a developer sees and controls how each agent is framed. `canPlay` decides whether an agent may take a role: an agent with no declared roles may play any.

### 3.5 Synthesis

`./synthesis` governs the final aggregation. In a parallel arrangement the synthesizer agent receives every worker's contribution and a synthesis scaffold (`composeSynthesisSystem`), and emits one answer. `governedSynthesis` is a deterministic, model-free merge that lays out each contribution with its role and agent attribution, the reproducible alternative when no synthesizer agent is desired.

### 3.6 The agent graph

`./graph` is the auditable artefact. `AgentGraph` mints sequential node ids and records nodes and edges; `renderDot` and `renderMermaid` render the run for any DOT or Mermaid viewer; `provenanceOf` walks the edges back from the final node to report exactly which agents contributed. This is the open answer to opaque routing: the whole composition is a value you can log, render, diff, and review.

### 3.7 The injectable client and adapters

The core never speaks a provider API. `AgentClient.invoke` is the seam. `./adapter` wraps an OpenAI-style chat function (`agentClientFromChat`) or a Vercel AI SDK call (`agentClientFromVercel`) as a client in two lines, and exposes the orchestrator as a framework-agnostic tool: `createOrchestrateTool` binds an instance into a descriptor (name `coryphaeus_orchestrate`, JSON Schema) plus a JSON-safe handler, with model-supplied input parsed defensively by `parseOrchestrateInput`. The agent pool is fixed by the host, never by the caller. `./agent` ships `createEchoClient`, a deterministic offline client for local runs, the CLI `--mock` path, and tests.

### 3.8 Audit trail

`AuditChain` records runs and decisions append-only. `append` chains a SHA-256 hash over the canonicalized record via the Web Crypto API; `verifyChain` recomputes and reports the first broken entry. Canonical JSON serialization (key-sorted, non-finite mapped to null) makes the chain reproducible across runtimes. The log is tamper-evident: any alteration of a past entry, or a broken link, is detected. It is not unalterable storage and not a signature.

---

## 4. Operational SLOs

The library is small; targets here are runtime characteristics, not service SLOs.

| Target | Budget |
|---|---|
| Runtime dependencies (required) | 0 |
| ESM core bundle (`dist/index.js`) | <= 12 KB brotli |
| Plan / forecast | synchronous, no model call |
| Per-step dispatch | one client invocation, recorded as a graph node |
| Budget enforcement | forecast-then-assert before every dispatch |
| Engines | Node >= 20.0.0 |
| Node-free core | the audit seal uses Web Crypto, not node:crypto |

Bundle budgets are enforced by `size-limit` in CI.

---

## 5. Stability promise

### 5.1 What counts as the public API

For 1.0.0 onward:

- Every name exported from the root and from each subpath export.
- Every type, interface, class shape, function signature, and discriminated-union variant reachable from those exports.
- The shape of `CoryphaeusConfig`, `RunOptions`, `AgentDescriptor`, `Task`, `Arrangement`, `RunResult`, the graph types, the snapshot type, and every audit type.
- The `AgentClient.invoke` contract.
- The CLI flags and subcommands of `coryphaeus` and its exit codes.
- The JSON schema of an orchestrator snapshot, a saved run, and an audit chain.

Not part of the public API:

- Anything inside `src/` that is not re-exported from a public entry point.
- The internal heuristics constants of the Regent.
- The format of any debug output.

### 5.2 SemVer policy

| Change | Bump |
|---|---|
| Bug fix, internal refactor, doc-only | patch (`1.0.0 -> 1.0.1`) |
| New export, new optional field, new entry point, a new Regent strategy | minor (`1.0.0 -> 1.1.0`) |
| Renaming/removing an export, signature change, snapshot schema change, CLI flag removal | major (`1.0.0 -> 2.0.0`) |

### 5.3 Deprecation policy

Breaking a public API requires:

1. **Announce** the deprecation in a minor release of the current major: add `@deprecated` JSDoc on the export.
2. **Ship** the deprecated API for at least one further minor of the same major. Consumers must always have a non-deprecated path.
3. **Remove** only in the next major release, accompanied by a `MIGRATING.md` with a migration recipe.

Security-driven exceptions ship in the next patch across all supported majors with a `### Security` CHANGELOG entry.

### 5.4 License and provenance invariants

- License stays Apache-2.0 within a major.
- `NOTICE` is preserved verbatim in the tarball.
- Every release is published with `--provenance` (SLSA attestation by GitHub Actions). Consumers can verify via `npm view @takk/coryphaeus@<version> --json | jq .dist.attestations`.

---

## 6. CLI

The `coryphaeus` binary exposes four subcommands. The CLI carries no provider credentials, so `run` orchestrates with the deterministic offline client behind `--mock`; real runs use the library API with an injected client.

### 6.1 `plan <task.json> --agents <agents.json>`

Shows the regent's arrangement and a cost forecast, without executing.

### 6.2 `run <task.json> --agents <agents.json> --mock`

Orchestrates the task offline with the deterministic client and prints the run, optionally writing it to a file.

### 6.3 `graph <run.json>`

Renders a saved run graph to Graphviz DOT, Mermaid, or JSON.

### 6.4 `audit-verify <chain.json>`

Verifies a sealed audit chain.

### 6.5 Flags

| Flag | Meaning |
|---|---|
| `--agents <agents.json>` | The agent roster (a JSON array of descriptors) |
| `--mock` | Orchestrate with the deterministic offline client (required by `run`) |
| `--budget <usd>` | A hard USD ceiling for the run |
| `--out <run.json>` | Write the full run result to a file |
| `--format <fmt>` | `run`: text (default) or json; `graph`: dot (default), mermaid, or json |
| `--json` | Shorthand for `--format json` |
| `--help`, `-h` | Show help |
| `--version`, `-v` | Show the version |

### 6.6 Exit codes

| Code | Meaning |
|---|---|
| `0` | Success |
| `2` | Usage or input error |
| `30` | The budget ceiling tripped |
| `20` | A broken audit chain |

---

## 7. Runtime expectations

- Coryphaeus is a library; it does not call out to any service at import time and makes no outbound network calls of its own. The only model calls are the ones the injected client makes to the providers you choose.
- Planning and forecasting are synchronous and deterministic for given inputs. Running is asynchronous because it awaits the client; given a deterministic client the run is reproducible.
- The core never speaks a provider API; it is orchestration logic over the injectable `AgentClient`.
- The budget is a hard ceiling enforced before dispatch, not an after-the-fact report.
- The audit seal and verification await the Web Crypto digest; everything else is provider-bound only through the client.

---

## 8. Test surface

- Unit tests for every module: canonical JSON, the budget arithmetic and the tracker, the roles, the agent registry and the echo client, the graph builder and renderers and provenance, synthesis, the heuristic regent across every topology and its guards, the orchestrator across all four topologies (with budget enforcement, audit sealing, and snapshot round-trip), the audit chain (known digest, tamper and broken-link detection), the adapters and the orchestrate tool, the JSON loaders, and the CLI run loop with its exit codes.
- A distribution smoke test that exercises the compiled ESM and CJS artifacts, a real orchestration, the audit chain, and spawns the compiled CLI as a single Node process.
- Runnable examples that import the compiled `dist` and produce every number from real execution.
- A composition benchmark (`benchmarks/composition-benchmark.mjs`) that runs the built orchestrator over a controlled error model with known ground truth, measuring the error reduction that the parallel-majority and pipeline-verifier topologies contribute. It is a mechanism demonstration, not an LLM quality claim.

Coverage thresholds enforced via `vitest.config.ts`: `lines >= 80`, `functions >= 80`, `statements >= 80`, `branches >= 80`.

---

## 9. Non-goals (in 1.0)

- A learned Regent (the 1.0 Regent is a transparent heuristic; a learned strategy with policies via bandits is planned behind the same `RegentStrategy` seam).
- Recursive self-composition (an agent that is itself an orchestrator is expressible through the client, but the 1.0 line ships flat topologies).
- An arrangement and policy marketplace (a later-stage roadmap item).
- A built-in transport or provider SDKs (the client is injected; a transport such as the conceptual @takk/caduceus is a separate package).
- Streaming token output (the 1.0 client contract returns a completed result; streaming is a later concern).
- Signed and timestamped audit seals (the current seal is integrity-only).

---

**Owner:** David C Cavalcante, davcavalcante@proton.me, Takk Innovate Studio, https://takk.ag
**Repository:** github.com/davccavalcante/coryphaeus
