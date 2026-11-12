import app from "./app";
import { logger } from "./lib/logger";
import { startWebhookWorker } from "./lib/webhookDelivery";
import { recoverInterruptedBusinessScans } from "./routes/business-scraper";
import { cleanupExpiredTestSessions } from "./lib/testData";
import {
  cleanupExpiredPendingDocuments,
  pendingDocumentCleanupEnabled,
} from "./lib/pendingDocumentCleanup";
import { startOutlookEmailSyncWorker } from "./lib/outlookEmailSync";

await recoverInterruptedBusinessScans();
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
