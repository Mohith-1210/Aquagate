/**
 * Cross-platform runner verifying timezone-invariant calendar arithmetic under
 * both IST (`Asia/Kolkata`) and US Pacific (`America/Los_Angeles`).
 */
import { spawnSync } from "node:child_process";

const TIMEZONES = ["Asia/Kolkata", "America/Los_Angeles"];
const TEST_FILES = [
  "tests/integrity-epht-boundary.test.ts",
  "tests/property-based.test.ts",
  "tests/parser-extraction.test.ts",
];

for (const tz of TIMEZONES) {
  console.log(`\n==> Running date & e-PHT boundary suite under TZ=${tz}`);
  const result = spawnSync(
    process.execPath,
    ["./node_modules/vitest/vitest.mjs", "run", ...TEST_FILES],
    {
      stdio: "inherit",
      env: { ...process.env, TZ: tz },
    }
  );
  if (result.status !== 0) {
    console.error(`Timezone test failed under TZ=${tz} with exit code ${result.status}`);
    process.exit(result.status ?? 1);
  }
}

console.log("\nAll timezone boundary suites passed under Asia/Kolkata and America/Los_Angeles.");
