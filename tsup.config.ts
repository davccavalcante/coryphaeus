import { defineConfig } from "tsup";

export default defineConfig({
  entry: {
    index: "src/index.ts",
    "orchestrator/index": "src/orchestrator/index.ts",
    "regent/index": "src/regent/index.ts",
    "roles/index": "src/roles/index.ts",
    "topology/index": "src/topology/index.ts",
    "agent/index": "src/agent/index.ts",
    "graph/index": "src/graph/index.ts",
    "budget/index": "src/budget/index.ts",
    "synthesis/index": "src/synthesis/index.ts",
    "audit/index": "src/audit/index.ts",
    "adapter/index": "src/adapter/index.ts",
    "node/index": "src/node/index.ts",
    "edge/index": "src/edge/index.ts",
    "cli/index": "src/cli/index.ts",
  },
  format: ["esm", "cjs"],
  dts: true,
  clean: true,
  sourcemap: false,
  splitting: false,
  treeshake: true,
  minify: false,
  platform: "neutral",
  target: "es2023",
  outExtension({ format }) {
    return { js: format === "cjs" ? ".cjs" : ".js" };
  },
});
