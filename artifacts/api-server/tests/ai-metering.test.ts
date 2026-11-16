import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { eq, inArray } from "drizzle-orm";
import { db, pool, workSettings, workUsage } from "@workspace/db";
import { runMetered } from "../src/lib/aiProvider";

assert.equal(process.env.NEXTFORM_ISOLATED_DATABASE, "1");
const database = new URL(process.env.DATABASE_URL!);
assert.equal(database.hostname, "127.0.0.1");
assert.equal(database.pathname, "/nextform_quick_actions_e2e_test");
const originalFetch = globalThis.fetch;
const originalKey = process.env.OPENAI_API_KEY;
const owners = Array.from({ length: 4 }, () => `metering-${randomUUID()}`);
const messages = [{ role: "user" as const, content: "Test" }];

async function usage(uid: string) {
  return await db.select().from(workUsage).where(eq(workUsage.userId, uid));
}

try {
  let requests = 0;
  globalThis.fetch = async (input, init) => {
    assert.equal(String(input), "https://api.openai.com/v1/chat/completions");
    assert.equal(init?.redirect, "manual", "the adapter cannot automatically forward a POST to another endpoint");
    requests++;
    throw new DOMException("synthetic private transport detail", "TimeoutError");
  };
  process.env.OPENAI_API_KEY = "fictitious-metering-key-not-a-provider-credential";
  for (const uid of owners) {
    await db.insert(workSettings).values({ userId: uid, maxMonthlyTokens: 1000 });
  }
  await assert.rejects(() => runMetered(owners[0]!, "gpt-4o-mini", 32, messages), { code: "AI_TIMEOUT" });
  const uncertain = (await usage(owners[0]!))[0]!;
  assert.equal(uncertain.status, "uncertain");
  assert.ok(uncertain.reservedTokens > 0);
  assert.equal(uncertain.inputTokens + uncertain.outputTokens, 0,
    "a reservation must not be fabricated as measured token consumption");
  await db.update(workSettings).set({ maxMonthlyTokens: uncertain.reservedTokens }).where(eq(workSettings.userId, owners[0]!));
  await assert.rejects(() => runMetered(owners[0]!, "gpt-4o-mini", 32, messages), { code: "AI_MONTHLY_TOKEN_LIMIT" });
  assert.equal(requests, 1, "uncertain consumption must prevent quota replenishment and another provider request");

  const beforeLocalFailure = requests;
  await assert.rejects(() => runMetered(owners[1]!, "gpt-4o-mini", 32, messages, {
    onProviderRequest: () => { throw new Error("local authorization rejected before dispatch"); },
  }), /local authorization rejected/);
  assert.equal(requests, beforeLocalFailure);
  assert.equal((await usage(owners[1]!))[0]!.reservedTokens, 0);
  assert.equal((await usage(owners[1]!))[0]!.status, "error");

  globalThis.fetch = async () => {
    requests++;
    return new Response('{"error":{"code":"invalid_api_key"}}', { status: 401 });
  };
  await assert.rejects(() => runMetered(owners[2]!, "gpt-4o-mini", 32, messages), { code: "OPENAI_CREDENTIALS" });
  assert.equal((await usage(owners[2]!))[0]!.reservedTokens, 0);
  assert.equal((await usage(owners[2]!))[0]!.status, "error");
  let redirectRequests = 0;
  globalThis.fetch = async (_input, init) => {
    redirectRequests++;
    assert.equal(init?.redirect, "manual");
    return new Response(null, { status: 307, headers: { Location: "https://unexpected.example.test/" } });
  };
  await assert.rejects(() => runMetered(owners[3]!, "gpt-4o-mini", 32, messages), { code: "OPENAI_PROVIDER_ERROR" });
  assert.equal(redirectRequests, 1, "a redirect must not lead to another request");
  assert.equal((await usage(owners[3]!))[0]!.status, "uncertain");
  console.log("PASS: uncertain provider outcomes retain estimated quota, block another dispatch and remain distinct from measured consumption; local/definitive rejections release reservations");
  console.log("PASS: direct OpenAI transport rejects redirects without a second request");
} finally {
  globalThis.fetch = originalFetch;
  if (originalKey === undefined) delete process.env.OPENAI_API_KEY;
  else process.env.OPENAI_API_KEY = originalKey;
  await db.delete(workUsage).where(inArray(workUsage.userId, owners));
  await db.delete(workSettings).where(inArray(workSettings.userId, owners));
  await pool.end();
}
