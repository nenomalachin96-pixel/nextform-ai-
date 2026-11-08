import assert from "node:assert/strict";
import {
  classifyOutlookMessage,
  fetchOutlookGraphPage,
  OutlookEmailSyncError,
} from "../src/lib/outlookEmailSync";

assert.deepEqual(classifyOutlookMessage({
  sender: "prospect@example.test",
  subject: "Richiesta preventivo",
  bodyPreview: "Vorrei conoscere i prezzi.",
}), { candidate: true, reason: "commercial_request" });

assert.equal(classifyOutlookMessage({
  sender: "contact@example.test",
  subject: "Consulta comercial",
  bodyPreview: "Me gustaría conocer presupuesto",
}).candidate, true, "Spanish commercial enquiries are detected locally");

assert.equal(classifyOutlookMessage({
  sender: "news@example.test",
  subject: "Newsletter e offerte speciali",
  bodyPreview: "Richiesta preventivo. Clicca unsubscribe",
}).candidate, false, "Marketing/newsletter content is excluded even if it contains a keyword");

assert.equal(classifyOutlookMessage({
  sender: "contact@example.test",
  subject: "Ciao",
  bodyPreview: "Ci vediamo domani",
}).candidate, false, "Non-commercial mail is not surfaced as a lead candidate");

assert.equal(classifyOutlookMessage({
  sender: "contact@example.test",
  subject: "Richiesta preventivo",
  bodyPreview: "Vorrei parlarne",
  isDraft: true,
}).candidate, false, "Draft messages are excluded");

const validUrl = "https://graph.microsoft.com/v1.0/me/mailFolders/inbox/messages/delta?$top=50";
let calls = 0;
const delays: number[] = [];
const result = await fetchOutlookGraphPage(validUrl, "fixture-token", async (_input, init) => {
  calls += 1;
  assert.equal(init?.method, "GET");
  assert.equal(init?.body, undefined, "Mailbox sync is read-only");
  assert.match(new Headers(init?.headers).get("Prefer") ?? "", /ImmutableId/);
  if (calls === 1) return new Response("", { status: 429, headers: { "Retry-After": "0" } });
  return new Response(JSON.stringify({ value: [], "@odata.deltaLink": validUrl }), {
    status: 200, headers: { "Content-Type": "application/json" },
  });
}, async (ms) => { delays.push(ms); });
assert.equal(calls, 2, "A 429 is retried with a bounded retry");
assert.deepEqual(result.value, []);
assert.equal(delays.length, 1);

let exhaustedCalls = 0;
const exhaustedDelays: number[] = [];
await assert.rejects(
  () => fetchOutlookGraphPage(validUrl, "fixture-token", async () => {
    exhaustedCalls += 1;
    return new Response("", { status: 429, headers: { "Retry-After": "30" } });
  }, async (ms) => { exhaustedDelays.push(ms); }),
  (error: unknown) => error instanceof OutlookEmailSyncError && error.code === "OUTLOOK_SYNC_RATE_LIMIT",
);
assert.equal(exhaustedCalls, 3, "Retries stop after the configured attempt limit");
assert.ok(exhaustedDelays.every((ms) => ms <= 1_500), "Retry-After waits are capped");

let rejectedCalls = 0;
await assert.rejects(
  () => fetchOutlookGraphPage(validUrl, "fixture-token", async () => {
    rejectedCalls += 1;
    return new Response("{}", { status: 401 });
  }, async () => {}),
  (error: unknown) => error instanceof OutlookEmailSyncError && error.code === "OUTLOOK_TOKEN_REJECTED",
);
assert.equal(rejectedCalls, 1, "Expired/rejected credentials are not retried");

let unsafeCursorCalls = 0;
await assert.rejects(
  () => fetchOutlookGraphPage("https://example.test/steal", "fixture-token", async () => {
    unsafeCursorCalls += 1;
    return new Response("{}");
  }),
  (error: unknown) => error instanceof OutlookEmailSyncError && error.code === "OUTLOOK_DELTA_CURSOR_INVALID",
);
assert.equal(unsafeCursorCalls, 0, "Only Microsoft Graph delta URLs can be followed");

console.log("PASS: local email classification, spam/draft exclusion, safe cursor URLs, bounded 429 retry, auth error handling, and read-only Graph transport.");
