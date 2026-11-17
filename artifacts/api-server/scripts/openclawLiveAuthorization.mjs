import { open, readFile, rename, unlink } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { dirname } from "node:path";

export const READY_PROMPT = "Reply with exactly the word READY";
export const READY_AUTHORIZATION_PATH = fileURLToPath(
  new URL("../../../docs/openclaw-ready-authorization.json", import.meta.url),
);

// Never create an authorization or recover a stale lock automatically. A crash
// after sending is indistinguishable from a lost remote response.
export async function claimReadyAuthorization(path = READY_AUTHORIZATION_PATH, acceptsLedger = () => true) {
  const lockPath = `${path}.lock`;
  let lock;
  try {
    lock = await open(lockPath, "wx", 0o600);
  } catch {
    throw new Error("OPENCLAW_LIVE_AUTHORIZATION_LOCKED");
  }
  const release = async () => {
    await lock.close();
    await unlink(lockPath);
  };
  let ledger;
  try {
    ledger = JSON.parse(await readFile(path, "utf8"));
    if (!acceptsLedger(ledger)
      || ledger.globalConsumptionState !== "available"
      || ledger.executionState !== "approved"
      || ledger.prompt !== READY_PROMPT
      || ledger.maxOutputTokens !== 16
      || ledger.automaticRetryAllowed !== false
      || ledger.providerFallbackAllowed !== false) {
      throw new Error("OPENCLAW_LIVE_AUTHORIZATION_BLOCKED");
    }
  } catch {
    await release();
    throw new Error("OPENCLAW_LIVE_AUTHORIZATION_BLOCKED");
  }

  const persist = async (record) => {
    const temporary = `${lockPath}.pending`;
    const file = await open(temporary, "wx", 0o600);
    try {
      await file.writeFile(`${JSON.stringify(record, null, 2)}\n`);
      await file.sync();
    } finally {
      await file.close();
    }
    await rename(temporary, path);
    const directory = await open(dirname(path), "r");
    try {
      await directory.sync();
    } finally {
      await directory.close();
    }
  };
  // Durable consumption precedes any network request. Keep the lock on storage
  // failure: sending must fail closed, not silently fall back to memory.
  try {
    ledger = {
      ...ledger,
      globalConsumptionState: "consumed",
      executionState: "in_progress",
      claimedAt: new Date().toISOString(),
    };
    await persist(ledger);
  } catch {
    await lock.close();
    throw new Error("OPENCLAW_LIVE_AUTHORIZATION_STORAGE_FAILED");
  }

  return async (report) => {
    try {
      await persist({
        ...ledger,
        executionState: report?.status === "passed" ? "completed" : "uncertain",
        finishedAt: new Date().toISOString(),
        // Persist only allowlisted diagnostic fields, never request headers,
        // provider bodies, arbitrary error messages or credentials.
        outcome: {
          status: report?.status === "passed" ? "passed" : "uncertain",
          ...(Number.isInteger(report?.httpStatus) ? { httpStatus: report.httpStatus } : {}),
        },
      });
      await release();
    } catch {
      await lock.close().catch(() => undefined);
      throw new Error("OPENCLAW_LIVE_AUTHORIZATION_STORAGE_FAILED");
    }
  };
}
