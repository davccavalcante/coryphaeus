// Shared fixtures for the Coryphaeus test suite: a small pool of agents covering every role, and a recording
// client that returns deterministic content with configurable per-agent confidence and token counts, so a full
// orchestration runs offline and every assertion is reproducible.

import { defineAgent } from "../src/agent/index.js";
import type { AgentClient, AgentDescriptor, AgentInvocation, Task } from "../src/types.js";

export const thinker1: AgentDescriptor = defineAgent({
  id: "think-1",
  provider: "openai",
  model: "o-think",
  roles: ["thinker"],
  quality: 0.9,
  cost: { inputPerMTok: 5, outputPerMTok: 15 },
});

export const worker1: AgentDescriptor = defineAgent({
  id: "work-1",
  provider: "anthropic",
  model: "claude-work",
  roles: ["worker"],
  quality: 0.8,
  cost: { inputPerMTok: 3, outputPerMTok: 15, cachedPerMTok: 0.3 },
});

export const worker2: AgentDescriptor = defineAgent({
  id: "work-2",
  provider: "local",
  model: "small-fast",
  roles: ["worker"],
  quality: 0.7,
  cost: { inputPerMTok: 0.5, outputPerMTok: 1.5 },
});

export const worker3: AgentDescriptor = defineAgent({
  id: "work-3",
  provider: "anthropic",
  model: "opus-heavy",
  roles: ["worker"],
  quality: 0.6,
  cost: { inputPerMTok: 8, outputPerMTok: 24 },
});

export const verifier1: AgentDescriptor = defineAgent({
  id: "verify-1",
  provider: "google",
  model: "gemini-verify",
  roles: ["verifier"],
  quality: 0.85,
  cost: { inputPerMTok: 1, outputPerMTok: 5 },
});

export const generalist: AgentDescriptor = defineAgent({
  id: "gen-1",
  provider: "openai",
  model: "gpt-general",
  quality: 0.5,
});

/** The standard pipeline-capable pool: a thinker, a worker, a verifier. */
export const pipelinePool: readonly AgentDescriptor[] = [thinker1, worker1, verifier1];

/** A fan-out pool with three workers, a thinker, and a verifier. */
export const fanoutPool: readonly AgentDescriptor[] = [thinker1, worker1, worker2, worker3, verifier1];

/** A recording client and the invocations it saw. */
export interface RecordingClient {
  readonly client: AgentClient;
  readonly calls: AgentInvocation[];
}

/** Options for {@link recordingClient}. */
export interface RecordingOptions {
  /** Per-agent confidence, keyed by agent id. Absent agents report no confidence (treated as fully confident). */
  readonly confidence?: Record<string, number>;
  readonly inputTokens?: number;
  readonly outputTokens?: number;
  readonly cachedTokens?: number;
}

/** A deterministic client that records every invocation and returns configurable content, tokens, and confidence. */
export function recordingClient(options: RecordingOptions = {}): RecordingClient {
  const calls: AgentInvocation[] = [];
  const client: AgentClient = {
    invoke(invocation: AgentInvocation) {
      calls.push(invocation);
      const firstLine = invocation.task.split(/\r?\n/, 1)[0] ?? "";
      const confidence = options.confidence?.[invocation.agent.id];
      return Promise.resolve({
        content: `${invocation.role}|${invocation.agent.id}|${firstLine}`,
        inputTokens: options.inputTokens ?? 100,
        outputTokens: options.outputTokens ?? 50,
        cachedTokens: options.cachedTokens ?? 0,
        ...(confidence !== undefined ? { confidence } : {}),
      });
    },
  };
  return { client, calls };
}

/** A short task (low complexity by length). */
export const shortTask: Task = { input: "Summarize the release notes." };

/** A long task (high complexity by length). */
export const longTask: Task = { input: "x".repeat(900) };
