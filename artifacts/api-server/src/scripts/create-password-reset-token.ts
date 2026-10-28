import { pool } from "@workspace/db";
import { issuePasswordResetToken } from "../lib/internalAuth";

const email = process.argv[2];
try {
  if (!email) throw new Error("Usage: pnpm auth:reset-token -- account@email");
  const result = await issuePasswordResetToken(email);
  console.log(`One-time password reset token (expires ${result.expiresAt.toISOString()}): ${result.token}`);
} catch (error) {
  const message = error instanceof Error ? error.message : "RESET_TOKEN_CREATION_FAILED";
  console.error(message === "AUTH_USER_NOT_FOUND" ? "Account not found." : message);
  process.exitCode = 1;
} finally {
  await pool.end();
}
