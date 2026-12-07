import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    tsconfigPaths: true,
  },
  test: {
    environment: "node",
    testTimeout: 15000,
    include: ["tests/**/*.test.ts"],
    exclude: ["e2e/**", "node_modules/**", ".next/**"],
    coverage: {
      provider: "v8",
      reporter: ["text", "json-summary"],
      include: ["src/lib/**/*.ts"],
      exclude: [
        "src/lib/pdf-text-locator.ts",
        "src/lib/gemini-ocr-client.ts",
        "src/lib/fda-client.ts",
        "src/lib/audit-client.ts",
        "src/lib/directory-upload.ts",
        "src/lib/history_storage.ts",
      ],
      thresholds: {
        lines: 80,
        statements: 80,
        functions: 80,
      },
    },
  },
});
