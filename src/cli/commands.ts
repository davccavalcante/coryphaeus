// The command logic behind the Coryphaeus CLI, kept separate from the executable shell so it can be unit-tested
// in-process with injected IO, never by spawning the tsx wrapper (whose signal forwarding masks exit codes).
// The CLI carries no provider credentials, so `run` orchestrates with the deterministic offline client behind
// `--mock`; real runs use the library API with an injected client. Exit codes: 0 ok, 2 usage or input error, 20
// a broken audit chain, 30 a budget exceeded.

import { writeFileSync } from "node:fs";
import {
  type AuditEntry,
  Coryphaeus,
  CoryphaeusError,
  createEchoClient,
  loadAgents,
  loadRun,
  loadTask,
  readJsonFile,
  renderDot,
  renderMermaid,
  verifyChain,
} from "../node/index.js";
import type { Arrangement, RunResult } from "../types.js";

/** Injected output sinks so the command logic never touches process streams directly. */
export interface CliIO {
  write: (line: string) => void;
  error: (line: string) => void;
}

const VERSION = "1.0.0";

const HELP = `coryphaeus <command> [options]

Commands:
  plan <task.json> --agents <agents.json>     show the regent's arrangement and a cost forecast, no execution
  run <task.json> --agents <agents.json> --mock   orchestrate the task offline with the deterministic client
  graph <run.json>                            render a saved run graph to DOT, Mermaid, or JSON
  audit-verify <chain.json>                   verify a sealed audit chain

Options:
  --agents <agents.json>   the agent roster (a JSON array of agent descriptors)
  --mock                   orchestrate with the deterministic offline client (required by run; no provider keys)
  --budget <usd>           a hard USD ceiling for the run
  --out <run.json>         write the full run result to a file
  --format <fmt>           run: text (default) or json; graph: dot (default), mermaid, or json
  --json                   shorthand for --format json
  --help, -h               show this help
  --version, -v            show the version

Exit codes: 0 ok, 2 usage or input error, 20 broken chain, 30 budget exceeded`;

interface ParsedArgs {
  command: string | undefined;
  positionals: string[];
  flags: Map<string, string | boolean>;
}

function parseArgs(argv: readonly string[]): ParsedArgs {
  const flags = new Map<string, string | boolean>();
  const positionals: string[] = [];
  const valued = new Set(["agents", "budget", "out", "format"]);
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i] as string;
    if (token.startsWith("--")) {
      const key = token.slice(2);
      const next = argv[i + 1];
      if (valued.has(key) && next !== undefined && !next.startsWith("--")) {
        flags.set(key, next);
        i++;
      } else {
        flags.set(key, true);
      }
    } else if (token.startsWith("-")) {
      flags.set(token.slice(1), true);
    } else {
      positionals.push(token);
    }
  }
  return { command: positionals[0], positionals: positionals.slice(1), flags };
}

function requirePositionals(positionals: string[], n: number, usage: string): void {
  if (positionals.length < n) {
    throw new CoryphaeusError("INVALID_CONFIG", `missing argument, usage: ${usage}`);
  }
}

function requireAgents(flags: Map<string, string | boolean>): string {
  const path = flags.get("agents");
  if (typeof path !== "string") {
    throw new CoryphaeusError("INVALID_CONFIG", "the --agents <agents.json> roster is required");
  }
  return path;
}

function formatArrangement(arrangement: Arrangement): string {
  const steps = arrangement.steps.map((step) => `${step.role}:${step.agent}`).join(" -> ");
  return `topology ${arrangement.topology} [${steps}]\n  rationale: ${arrangement.rationale}`;
}

function planCommand(
  positionals: string[],
  flags: Map<string, string | boolean>,
  json: boolean,
  io: CliIO,
): number {
  requirePositionals(positionals, 1, "coryphaeus plan <task.json> --agents <agents.json>");
  const agents = loadAgents(requireAgents(flags));
  const task = loadTask(positionals[0] as string);
  const coryphaeus = new Coryphaeus({ client: createEchoClient(), agents });
  const forecast = coryphaeus.forecast(task);
  if (json) {
    io.write(JSON.stringify(forecast, null, 2));
    return 0;
  }
  io.write(formatArrangement(forecast.arrangement));
  io.write(
    `  forecast: ${forecast.estimatedCostUsd.toFixed(6)} USD across ${forecast.perStep.length} step(s)`,
  );
  for (const step of forecast.perStep) {
    io.write(`    ${step.role}:${step.agent} ~ ${step.estimatedCostUsd.toFixed(6)} USD`);
  }
  return 0;
}

function formatRun(result: RunResult): string {
  const lines = [
    `run ${result.run}`,
    `topology ${result.topology}`,
    `output: ${result.output}`,
    `cost: ${result.cost.costUsd.toFixed(6)} USD (${result.cost.inputTokens} in, ${result.cost.outputTokens} out, ${result.cost.cachedTokens} cached)`,
    `provenance: final ${result.provenance.finalNode}, contributors [${result.provenance.contributors.join(", ")}]`,
    "graph:",
  ];
  for (const node of result.nodes) {
    lines.push(`  ${node.id} ${node.role}:${node.agent} (${node.model}) ${node.costUsd.toFixed(6)} USD`);
  }
  for (const edge of result.edges) {
    lines.push(`  ${edge.from} -> ${edge.to}`);
  }
  return lines.join("\n");
}

async function runCommand(
  positionals: string[],
  flags: Map<string, string | boolean>,
  json: boolean,
  io: CliIO,
): Promise<number> {
  requirePositionals(positionals, 1, "coryphaeus run <task.json> --agents <agents.json> --mock");
  if (!flags.has("mock")) {
    io.error("run requires --mock: the CLI carries no provider credentials.");
    io.error(
      "Use the library API with an injected client for real provider runs, or pass --mock to orchestrate offline.",
    );
    return 2;
  }
  const agents = loadAgents(requireAgents(flags));
  const task = loadTask(positionals[0] as string);
  const coryphaeus = new Coryphaeus({ client: createEchoClient(), agents });

  const budgetFlag = flags.get("budget");
  let budgetUsd: number | undefined;
  if (typeof budgetFlag === "string") {
    budgetUsd = Number(budgetFlag);
    if (!Number.isFinite(budgetUsd) || budgetUsd < 0) {
      throw new CoryphaeusError(
        "INVALID_CONFIG",
        `--budget must be a non-negative number, got ${budgetFlag}`,
      );
    }
  }

  const result = await coryphaeus.run(task, budgetUsd !== undefined ? { budgetUsd } : {});

  const out = flags.get("out");
  if (typeof out === "string") {
    writeFileSync(out, JSON.stringify(result, null, 2));
    io.write(`wrote run result to ${out}`);
  }
  io.write(json ? JSON.stringify(result, null, 2) : formatRun(result));
  return 0;
}

function graphCommand(
  positionals: string[],
  flags: Map<string, string | boolean>,
  json: boolean,
  io: CliIO,
): number {
  requirePositionals(positionals, 1, "coryphaeus graph <run.json>");
  const result = loadRun(positionals[0] as string);
  const view = { nodes: result.nodes, edges: result.edges };
  const format = json ? "json" : (flags.get("format") ?? "dot");
  if (format === "json") {
    io.write(JSON.stringify(view, null, 2));
  } else if (format === "mermaid") {
    io.write(renderMermaid(view));
  } else if (format === "dot") {
    io.write(renderDot(view));
  } else {
    throw new CoryphaeusError(
      "INVALID_CONFIG",
      `--format must be dot, mermaid, or json, got ${String(format)}`,
    );
  }
  return 0;
}

async function auditVerifyCommand(positionals: string[], json: boolean, io: CliIO): Promise<number> {
  requirePositionals(positionals, 1, "coryphaeus audit-verify <chain.json>");
  const data = readJsonFile(positionals[0] as string);
  if (!Array.isArray(data)) {
    throw new CoryphaeusError("INVALID_SNAPSHOT", "audit chain file must be a JSON array of entries");
  }
  const result = await verifyChain(data as AuditEntry[]);
  if (json) {
    io.write(JSON.stringify(result, null, 2));
  } else {
    io.write(result.valid ? "audit chain valid" : `audit chain BROKEN at entry ${result.brokenAt}`);
  }
  return result.valid ? 0 : 20;
}

/** Run one CLI invocation. Returns the process exit code. */
export async function run(argv: readonly string[], io: CliIO): Promise<number> {
  const { command, positionals, flags } = parseArgs(argv);

  if (flags.has("version") || flags.has("v")) {
    io.write(VERSION);
    return 0;
  }
  if (flags.has("help") || flags.has("h") || command === undefined) {
    io.write(HELP);
    return 0;
  }

  const json = flags.has("json") || flags.get("format") === "json";
  try {
    switch (command) {
      case "plan":
        return planCommand(positionals, flags, json, io);
      case "run":
        return await runCommand(positionals, flags, json, io);
      case "graph":
        return graphCommand(positionals, flags, json, io);
      case "audit-verify":
        return await auditVerifyCommand(positionals, json, io);
      default:
        io.error(`unknown command: ${command}`);
        io.write(HELP);
        return 2;
    }
  } catch (error) {
    if (error instanceof CoryphaeusError) {
      io.error(`${error.code}: ${error.message}`);
      return error.code === "BUDGET_EXCEEDED" ? 30 : 2;
    }
    io.error(`error: ${(error as Error).message ?? String(error)}`);
    return 2;
  }
}
