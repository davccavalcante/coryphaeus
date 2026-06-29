// Adapter and tool: migrating onto Coryphaeus costs two lines. Wrap an existing OpenAI-style chat function as
// the injected client, then expose the whole orchestrator as a framework-agnostic tool (the shape MCP servers
// and LLM tool-calling APIs expect) so a non-human entity can compose a fleet of models with a single call.
//
// Run against the built artifact: node examples/adapter-and-tool.mjs

import { agentClientFromChat, Coryphaeus, createOrchestrateTool, defineAgent } from "../dist/index.js";

// A stand-in for any OpenAI-compatible endpoint. A real one would POST to a provider; this one answers locally so
// the example needs no keys. The adapter maps the invocation to model, system, and messages, and maps the
// response (content plus usage) back into a result.
async function chat(request) {
  const lastUser = [...request.messages].reverse().find((message) => message.role === "user");
  return {
    content: `(${request.model}) handled: ${(lastUser?.content ?? "").slice(0, 50)}`,
    usage: { inputTokens: 350, outputTokens: 180 },
  };
}

const pool = [
  defineAgent({ id: "planner", provider: "openai", model: "o-planner", roles: ["thinker"], quality: 0.9, cost: { inputPerMTok: 5, outputPerMTok: 15 } }),
  defineAgent({ id: "builder", provider: "anthropic", model: "claude-builder", roles: ["worker"], quality: 0.82, cost: { inputPerMTok: 3, outputPerMTok: 15 } }),
  defineAgent({ id: "checker", provider: "google", model: "gemini-checker", roles: ["verifier"], quality: 0.86, cost: { inputPerMTok: 1, outputPerMTok: 5 } }),
];

const coryphaeus = new Coryphaeus({ client: agentClientFromChat(chat), agents: pool });

console.log("Coryphaeus adapter and tool");
console.log("===========================");

const direct = await coryphaeus.run({ input: "x".repeat(300) }, { runId: "via-adapter" });
console.log(`via the chat adapter: topology=${direct.topology}, cost=${direct.cost.costUsd.toFixed(6)} USD`);
console.log(`final answer: ${direct.output}`);

// The orchestrate tool: a descriptor plus a JSON-safe handler, ready to register with an MCP server.
const tool = createOrchestrateTool(coryphaeus);
console.log(`\ntool name  : ${tool.name}`);
console.log(`tool schema: required ${JSON.stringify(tool.inputSchema.required)}`);
const toolResult = await tool.handler({ task: "Audit the dependency tree for known advisories.", complexity: "high" });
console.log(`tool run   : topology=${toolResult.topology}, contributors=${toolResult.provenance.contributors.length}`);
