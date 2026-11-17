import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { runDirectReadyProbe } from "./directReadyProbe.mjs";

// Invoke through the existing tsx workspace only after a new, specific approval.
// No approval file is manufactured by this executable, even with the opt-in flag.
async function main() {
  if (process.env.NEXTFORM_DIRECT_OPENAI_READY_APPROVED !== "1" || process.argv[2] !== "--execute") {
    return { status: "blocked", requestAttempts: 0, errorCode: "DIRECT_READY_NOT_ENABLED" };
  }
  if (!process.env.OPENAI_API_KEY?.trim()) {
    return { status: "blocked", requestAttempts: 0, errorCode: "OPENAI_NOT_CONFIGURED" };
  }
  const cwd = fileURLToPath(new URL("../../../", import.meta.url));
  const sources = [
    "artifacts/api-server/scripts/runDirectReadyProbe.mjs",
    "artifacts/api-server/scripts/directReadyProbe.mjs",
    "artifacts/api-server/scripts/openclawLiveAuthorization.mjs",
    "artifacts/api-server/src/lib/aiProvider.ts",
    "artifacts/api-server/src/lib/aiModels.ts",
  ];
  let sourceCommit;
  try {
    sourceCommit = execFileSync("git", ["rev-parse", "HEAD"], { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
    execFileSync("git", ["ls-files", "--error-unmatch", "--", ...sources], { cwd, stdio: "ignore" });
    execFileSync("git", ["diff", "--quiet", "HEAD"], { cwd, stdio: "ignore" });
  } catch {
    return { status: "blocked", requestAttempts: 0, errorCode: "DIRECT_READY_SOURCE_NOT_REVIEWED" };
  }
  // Import the existing adapter against an unreachable synthetic DB. The direct
  // completion function does not query it; never connect to a real customer DB.
  process.env.DATABASE_URL = "postgresql://fixture@127.0.0.1:1/direct_ready_no_database";
  process.env.NODE_ENV = "test";
  process.env.NEXTFORM_ENABLE_SCHEDULED_OUTLOOK_SYNC = "0";
  process.env.NEXTFORM_ENABLE_WEBHOOK_WORKER = "0";
  const { openAIProvider } = await import("../src/lib/aiProvider.ts");
  const { pool } = await import("@workspace/db");
  const report = await runDirectReadyProbe({ sourceCommit, complete: ({ model, maxTokens, messages, onProviderRequest }) =>
    openAIProvider.complete(model, maxTokens, messages, { timeoutMs: 20_000, onProviderRequest }) });
  try {
    await pool.end();
  } catch {
    return { ...report, status: "uncertain", errorCode: "DIRECT_READY_CLEANUP_FAILED" };
  }
  return report;
}

try {
  const report = await main();
  console.log(JSON.stringify(report));
  if (report.status !== "passed") process.exitCode = 1;
} catch {
  console.log(JSON.stringify({ status: "blocked", requestAttempts: 0, errorCode: "DIRECT_READY_PREFLIGHT_FAILED" }));
  process.exitCode = 1;
}
