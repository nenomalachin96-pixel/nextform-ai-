import { createServer } from "node:http";
import { pool } from "@workspace/db";
import { withStartupDatabaseDeadline } from "../src/lib/startupDatabase";

const marker = process.env.TEST_STARTUP_MARKER ?? "";
const port = Number(process.env.PORT);
if (!marker || !Number.isInteger(port) || port < 1) {
  throw new Error("isolated startup fixture configuration is missing");
}

const server = createServer((_request, response) => {
  response.end("should not be reachable before database recovery");
});

try {
  process.stdout.write("TEST_STARTUP_DEADLINE_ARMED\n");
  await withStartupDatabaseDeadline(async () => {
    process.stdout.write("TEST_STARTUP_RECOVERY_OPERATION_ENTERED\n");
    const client = await pool.connect();
    try {
      await client.query(`SELECT pg_sleep(30) /* ${marker} */`);
    } finally {
      client.release();
    }
  });
  server.listen(port, "127.0.0.1", () => {
    process.stdout.write("TEST_STARTUP_LISTENING\n");
  });
} catch (error) {
  const timedOut = Boolean(
    error && typeof error === "object" && "code" in error &&
    (error as { code?: unknown }).code === "QUERY_TIMEOUT",
  );
  process.stdout.write(timedOut ? "TEST_STARTUP_DATABASE_RECOVERY_TIMEOUT\n" : "TEST_STARTUP_DATABASE_RECOVERY_FAILED\n");
  process.exit(1);
}
