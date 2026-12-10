import { defineConfig, devices } from "@playwright/test";

const targetBaseUrl = process.env.BASE_URL?.trim() || "http://127.0.0.1:3025";

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: false,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  workers: 1,
  reporter: "list",
  timeout: 60_000,
  use: {
    baseURL: targetBaseUrl,
    trace: "on-first-retry",
  },
  projects: [
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"] },
    },
  ],
  ...(process.env.BASE_URL
    ? {}
    : {
        webServer: {
          command: "npm run start -- -p 3025",
          url: "http://127.0.0.1:3025",
          reuseExistingServer: !process.env.CI,
          timeout: 60_000,
          env: {
            GEMINI_API_KEY: "",
            ...(process.env.CERT_SIGNING_KEY ? { CERT_SIGNING_KEY: process.env.CERT_SIGNING_KEY } : {}),
          },
        },
      }),
});
