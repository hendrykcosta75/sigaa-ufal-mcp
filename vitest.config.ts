import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["test/**/*.test.ts"],
    coverage: {
      provider: "v8",
      include: ["src/**/*.ts"],
      // Pontos de entrada que só fazem I/O com o SIGAA real ou com o cliente MCP.
      exclude: ["src/index.ts", "src/check-login.ts", "src/smoke.ts"],
      reporter: ["text", "lcov"],
      thresholds: { lines: 80, functions: 80, branches: 70, statements: 80 },
    },
  },
});
