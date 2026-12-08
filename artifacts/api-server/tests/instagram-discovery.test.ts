import assert from "node:assert/strict";
import { discoverInstagramProfile, MetaInstagramError } from "../src/lib/metaInstagram";
import { normalizeInstagramUsername } from "../src/lib/workspace";

assert.equal(normalizeInstagramUsername("@NextForm.Consulting"), "nextform.consulting");
assert.equal(normalizeInstagramUsername("https://www.instagram.com/some_brand/?hl=it"), "some_brand");
assert.equal(normalizeInstagramUsername("  "), "");
assert.throws(() => normalizeInstagramUsername("not valid name!"), { code: "INVALID_INSTAGRAM_USERNAME" });

let requested = "";
const ok = (async (url: URL | string) => {
  requested = String(url);
  return new Response(JSON.stringify({
    business_discovery: {
      username: "some_brand", name: "Some Brand", biography: "Bio", website: "https://brand.example",
      followers_count: 1200, follows_count: 80, media_count: 45,
      media: { data: [{ permalink: "https://instagram.com/p/x", caption: "Hello", like_count: 10, comments_count: 2 }] },
    },
  }), { status: 200 });
}) as typeof fetch;
const profile = await discoverInstagramProfile("token", "17841400000000000", "some_brand", ok);
assert.ok(requested.startsWith("https://graph.facebook.com/v23.0/17841400000000000?"));
assert.ok(decodeURIComponent(requested).includes("business_discovery.username(some_brand)"));
assert.equal(profile.followers, 1200);
assert.equal(profile.recentMedia[0]!.likes, 10);
assert.equal(profile.recentMedia[0]!.mediaType, null);

const notFound = (async () => new Response(JSON.stringify({ error: { code: 110, message: "Invalid user id" } }), { status: 400 })) as typeof fetch;
await assert.rejects(discoverInstagramProfile("token", "1784", "missing_user", notFound),
  (error: unknown) => error instanceof MetaInstagramError && error.code === "INSTAGRAM_PROFILE_NOT_FOUND");
await assert.rejects(discoverInstagramProfile("token", "abc", "x", ok),
  (error: unknown) => error instanceof MetaInstagramError && error.code === "META_PROFILE_INCOMPLETE");
console.log("PASS: instagram discovery");

// --- sender lookup goes through the Page token
{
  const { readInstagramSender } = await import("../src/lib/metaInstagram");
  const seen: string[] = [];
  const fetcher = (async (url: URL | string, init?: RequestInit) => {
    const u = String(url);
    const auth = String((init?.headers as Record<string, string>)?.Authorization ?? "");
    seen.push(`${u.includes("/me/accounts") ? "accounts" : "sender"}:${auth}`);
    if (u.includes("/me/accounts")) {
      return new Response(JSON.stringify({ data: [
        { access_token: "other-page", instagram_business_account: { id: "999" } },
        { access_token: "page-token", instagram_business_account: { id: "1784" } },
      ] }), { status: 200 });
    }
    return new Response(JSON.stringify({ name: "Mario Rossi", username: "mario.rossi" }), { status: 200 });
  }) as typeof fetch;
  const sender = await readInstagramSender("user-token", "1784", "1686617169665585", fetcher);
  assert.deepEqual(sender, { name: "Mario Rossi", username: "mario.rossi" });
  assert.deepEqual(seen, ["accounts:Bearer user-token", "sender:Bearer page-token"]);
  const none = await readInstagramSender("user-token", "555", "1686617169665585", fetcher);
  assert.equal(none, null, "no linked page: no lookup");
  console.log("PASS: instagram sender lookup");
}
