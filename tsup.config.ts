import { defineConfig } from "tsup";

export default defineConfig({
  entry: {
    index: "src/index.ts",
    "adapters/ai-sdk": "src/adapters/ai-sdk.ts",
    "adapters/openai": "src/adapters/openai.ts",
    "adapters/langchain": "src/adapters/langchain.ts",
  },
  format: ["esm", "cjs"],
  dts: true,
  clean: true,
  sourcemap: false,
  splitting: true,
  target: "node22",
  external: ["@paymos/sdk", "ai", "@langchain/core"],
});
