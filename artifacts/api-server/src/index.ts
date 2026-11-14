import { logger } from "./lib/logger";
import { safeDatabaseErrorCode } from "./lib/databaseError";
import { STARTUP_DATABASE_RECOVERY_TIMEOUT_MS, withStartupDatabaseDeadline } from "./lib/startupDatabase";

let startupModules: Awaited<ReturnType<typeof loadStartupModules>>;

async function loadStartupModules() {
  const { recoverInterruptedBusinessScans } = await import("./routes/business-scraper");
  await recoverInterruptedBusinessScans();
  return Promise.all([
    import("./app"),
    import("./lib/webhookDelivery"),
    import("./lib/testData"),
    import("./lib/pendingDocumentCleanup"),
    import("./lib/outlookEmailSync"),
  ]);
}

try {
  logger.info(
    {
      event: "api_startup_database_recovery_started",
      databaseUrlConfigured: Boolean(process.env.DATABASE_URL),
      recoveryDeadlineMs: STARTUP_DATABASE_RECOVERY_TIMEOUT_MS,
    },
    "Checking database before listening",
  );
  startupModules = await withStartupDatabaseDeadline(loadStartupModules);
} catch (error) {
  const timedOut = Boolean(
    error &&
    typeof error === "object" &&
    "code" in error &&
    (error as { code?: unknown }).code === "QUERY_TIMEOUT",
  );
  const code = timedOut ? "DATABASE_RECOVERY_TIMEOUT" : safeDatabaseErrorCode(error);
  logger.fatal(
    { event: "api_startup_database_recovery_failed", code },
    "API startup aborted before listening",
  );
  throw new Error(`API startup aborted before listening (${code})`);
}

const [
  { default: app },
  { startWebhookWorker },
  { cleanupExpiredTestSessions },
  { cleanupExpiredPendingDocuments, pendingDocumentCleanupEnabled },
  { startOutlookEmailSyncWorker },
] = startupModules;

startWebhookWorker();
startOutlookEmailSyncWorker();
const testDataCleanupTimer = setInterval(() => {
  void cleanupExpiredTestSessions().catch(() => {
    logger.warn({ code: "TEST_DATA_CLEANUP_RETRY_DEFERRED" }, "test namespace cleanup will retry");
  });
}, 5 * 60 * 1000);
testDataCleanupTimer.unref();
if (pendingDocumentCleanupEnabled()) {
  const pendingDocumentCleanupTimer = setInterval(() => {
    void cleanupExpiredPendingDocuments().catch(() => {
      logger.warn({ code: "PENDING_DOCUMENT_CLEANUP_RETRY_DEFERRED" }, "expired pending document cleanup will retry");
    });
  }, 5 * 60 * 1000);
  pendingDocumentCleanupTimer.unref();
  void cleanupExpiredPendingDocuments().catch(() => {
    logger.warn({ code: "PENDING_DOCUMENT_CLEANUP_RETRY_DEFERRED" }, "expired pending document cleanup will retry");
  });
}
void cleanupExpiredTestSessions().catch(() => {
  logger.warn({ code: "TEST_DATA_CLEANUP_RETRY_DEFERRED" }, "test namespace cleanup will retry");
});

const rawPort = process.env["PORT"];

if (!rawPort) {
  throw new Error(
    "PORT environment variable is required but was not provided.",
  );
}

const port = Number(rawPort);

if (Number.isNaN(port) || port <= 0) {
  throw new Error(`Invalid PORT value: "${rawPort}"`);
}

app.listen(port, (err) => {
  if (err) {
    logger.error({ err }, "Error listening on port");
    process.exit(1);
  }

  logger.info({ port }, "Server listening");
});
