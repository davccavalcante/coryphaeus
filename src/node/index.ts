// The only entry point that touches a Node built-in. It re-exports the full core and adds disk loaders so a Node
// service can read an agent roster, a task, or a saved run graph from JSON files. Everything is defensively
// validated through the same constructors the library uses, so a malformed file fails with a typed error rather
// than a silent bad orchestration. For edge runtimes and the browser import `@takk/coryphaeus/edge` instead.

import { readFileSync } from "node:fs";
import { defineAgent } from "../agent/index.js";
import { CoryphaeusError, invariant } from "../errors.js";
import type {
  AgentDescriptor,
  Complexity,
  CostProfile,
  GraphEdge,
  GraphNode,
  LatencyMode,
  Role,
  RunResult,
  Task,
} from "../types.js";

export * from "../index.js";

function readTextFile(path: string): string {
  try {
    return readFileSync(path, "utf8");
  } catch (error) {
    throw new CoryphaeusError("INVALID_CONFIG", `cannot read file ${path}: ${(error as Error).message}`);
  }
}

/** Read and parse a JSON file, throwing a typed error on a read or parse failure. */
export function readJsonFile(path: string): unknown {
  const text = readTextFile(path);
  try {
    return JSON.parse(text);
  } catch {
    throw new CoryphaeusError("INVALID_CONFIG", `invalid JSON in ${path}`);
  }
}

/** Load an agent roster from a JSON array of agent descriptors, validated through {@link defineAgent}. */
export function loadAgents(path: string): AgentDescriptor[] {
  const data = readJsonFile(path);
  invariant(Array.isArray(data), "INVALID_AGENT", `${path} must be a JSON array of agents`);
  return data.map((raw, index) => {
    invariant(typeof raw === "object" && raw !== null, "INVALID_AGENT", `agent ${index} must be an object`);
    const row = raw as Record<string, unknown>;
    invariant(typeof row["id"] === "string", "INVALID_AGENT", `agent ${index} id must be a string`);
    invariant(
      typeof row["provider"] === "string",
      "INVALID_AGENT",
      `agent ${index} provider must be a string`,
    );
    invariant(typeof row["model"] === "string", "INVALID_AGENT", `agent ${index} model must be a string`);
    return defineAgent({
      id: row["id"],
      provider: row["provider"],
      model: row["model"],
      ...(Array.isArray(row["roles"]) ? { roles: row["roles"] as readonly Role[] } : {}),
      ...(typeof row["cost"] === "object" && row["cost"] !== null
        ? { cost: row["cost"] as CostProfile }
        : {}),
      ...(typeof row["quality"] === "number" ? { quality: row["quality"] } : {}),
    });
  });
}

/** Load a task from a JSON object with an `input` and optional hints. */
export function loadTask(path: string): Task {
  const data = readJsonFile(path);
  invariant(typeof data === "object" && data !== null, "INVALID_TASK", `${path} must be a JSON object`);
  const row = data as Record<string, unknown>;
  invariant(
    typeof row["input"] === "string" && row["input"].trim().length > 0,
    "INVALID_TASK",
    "task input must be a non-empty string",
  );
  const system = row["system"];
  const complexity = row["complexity"];
  const latencyMode = row["latencyMode"];
  invariant(
    system === undefined || typeof system === "string",
    "INVALID_TASK",
    "task system must be a string",
  );
  invariant(
    complexity === undefined || complexity === "low" || complexity === "medium" || complexity === "high",
    "INVALID_TASK",
    'task complexity must be "low", "medium", or "high"',
  );
  invariant(
    latencyMode === undefined || latencyMode === "fast" || latencyMode === "deep",
    "INVALID_TASK",
    'task latencyMode must be "fast" or "deep"',
  );
  return {
    input: row["input"],
    ...(typeof system === "string" ? { system } : {}),
    ...(complexity !== undefined ? { complexity: complexity as Complexity } : {}),
    ...(latencyMode !== undefined ? { latencyMode: latencyMode as LatencyMode } : {}),
  };
}

/** Load a saved run graph from a JSON file, validating the node and edge arrays exist. */
export function loadRun(path: string): RunResult {
  const data = readJsonFile(path);
  invariant(typeof data === "object" && data !== null, "INVALID_SNAPSHOT", `${path} must be a JSON object`);
  const row = data as Record<string, unknown>;
  invariant(Array.isArray(row["nodes"]), "INVALID_SNAPSHOT", "run file must have a nodes array");
  invariant(Array.isArray(row["edges"]), "INVALID_SNAPSHOT", "run file must have an edges array");
  return data as unknown as RunResult;
}

/** A run graph view loadable for rendering: just the nodes and edges. */
export type { GraphEdge, GraphNode };
