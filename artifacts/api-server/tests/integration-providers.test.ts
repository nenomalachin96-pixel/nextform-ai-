import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import {
  decryptProviderToken,
  encryptProviderToken,
  exchangeIntegrationCode,
  INTEGRATION_PROVIDER_CONFIG,
  integrationConfigMissing,
  revokeIntegrationProviderToken,
  refreshIntegrationAccessToken,
  startIntegrationAuthorization,
} from "../src/lib/integrationProviders";
import { verifyMetaWebhookSignature } from "../src/lib/integrationSecurity";
import {
  createMicrosoftCalendarEvent,
  listMicrosoftCalendarEvents,
  verifyMicrosoftCapability,
} from "../src/lib/microsoftCalendar";
import type { AppIntegrationProvider } from "@workspace/db";

const providers = Object.keys(INTEGRATION_PROVIDER_CONFIG) as AppIntegrationProvider[];

async function main() {
  const secretNames = [...new Set(Object.values(INTEGRATION_PROVIDER_CONFIG).flatMap((config) => config.env))];
  const previousEnvironment = new Map(secretNames.map((name) => [name, process.env[name]]));
  const previousSessionSecret = process.env.SESSION_SECRET;
  process.env.SESSION_SECRET = "integration-provider-fixture-session-secret-32-bytes";

  for (const [index, provider] of providers.entries()) {
    const config = INTEGRATION_PROVIDER_CONFIG[provider];
    const [clientIdName, clientSecretName, redirectName] = config.env;
    process.env[clientIdName] = `fixture-client-${index}`;
    process.env[clientSecretName] = `fixture-client-secret-${index}`;
    process.env[redirectName] = `https://oauth.fixture.invalid${config.redirectPath}`;
    assert.deepEqual(integrationConfigMissing(provider), [], `${provider} accepts a complete HTTPS callback configuration`);

    const state = `fixture-state-${provider}`;
    const { authorizationUrl, verifier } = startIntegrationAuthorization(provider, state);
    const authorization = new URL(authorizationUrl);
    assert.equal(authorization.searchParams.get("state"), state);
    assert.ok(authorization.searchParams.has("scope"));
    assert.equal(authorization.searchParams.has("client_secret"), false, "client secrets never appear in the browser redirect");
    if (provider === "microsoft_graph") {
      assert.equal(authorization.origin, "https://login.microsoftonline.com");
      assert.equal(authorization.pathname, "/common/oauth2/v2.0/authorize");
      assert.equal(authorization.searchParams.get("redirect_uri"), `https://oauth.fixture.invalid${config.redirectPath}`);
      const scopes = authorization.searchParams.get("scope")?.split(" ") ?? [];
      assert.ok(scopes.includes("Mail.Read"), "Outlook authorization includes read-only Mail.Read");
      assert.equal(scopes.includes("Calendars.ReadWrite"), false,
        "the default Microsoft authorization is the Email capability and excludes unrelated Calendar write access");
      assert.ok(scopes.includes("Mail.Send"), "Outlook authorization requests Mail.Send (password recovery email from the owner's Outlook)");
    }
    if (provider === "instagram_graph") {
      const scopes = authorization.searchParams.get("scope")?.split(" ") ?? [];
      assert.deepEqual(scopes, [
        "instagram_basic",
        "instagram_manage_insights",
        "instagram_manage_messages",
        "pages_show_list",
        "pages_read_engagement",
        "business_management",
      ], "Instagram requests only its declared account and inbound-message permissions");
      assert.equal(scopes.includes("instagram_content_publish"), false);
    }
    if (provider === "tiktok_business") {
      assert.deepEqual(authorization.searchParams.get("scope")?.split(",") ?? [], ["user.info.basic"],
        "TikTok authorization remains profile-only until message access is approved");
    }
    if (config.usesPkce) {
      assert.ok(verifier, `${provider} returns a server-side PKCE verifier`);
      assert.ok(authorization.searchParams.get("code_challenge"));
      assert.equal(authorization.searchParams.get("code_challenge_method"), "S256");
    } else {
      assert.equal(verifier, null);
      assert.equal(authorization.searchParams.has("code_challenge"), false);
    }

    const calls: string[] = [];
    const fetcher: typeof fetch = async (input, init) => {
      const url = String(input);
      calls.push(url);
      if (url === config.tokenUrl) {
        assert.equal(String(init?.body).includes(`fixture-client-secret-${index}`), true,
          "client secret is exchanged only by the server-side adapter");
        if (provider === "tiktok_business") {
          return new Response(JSON.stringify({
            data: { access_token: `fixture-access-${provider}`, refresh_token: `fixture-refresh-${provider}`, expires_in: 3600 },
          }), { status: 200, headers: { "content-type": "application/json" } });
        }
        return new Response(JSON.stringify({
          access_token: `fixture-access-${provider}`,
          refresh_token: `fixture-refresh-${provider}`,
          expires_in: 3600,
          ...(provider === "microsoft_graph" ? { scope: "User.Read Mail.Read Calendars.ReadWrite" } : {}),
        }), { status: 200, headers: { "content-type": "application/json" } });
      }
      if (url.startsWith("https://graph.microsoft.com/v1.0/me?")) {
        return new Response(JSON.stringify({ id: "ms-user-fixture", displayName: "Microsoft fixture" }), { status: 200 });
      }
      if (url === "https://openidconnect.googleapis.com/v1/userinfo") {
        return new Response(JSON.stringify({ sub: "google-user-fixture", email: "calendar@example.test" }), { status: 200 });
      }
      if (provider === "instagram_graph" && url.startsWith("https://graph.facebook.com/v23.0/me/accounts?")) {
        return new Response(JSON.stringify({ data: [{
          id: "fixture-page",
          instagram_business_account: { id: "fixture-instagram-business-account", username: "fixture_brand" },
        }] }), { status: 200 });
      }
      if (provider === "instagram_graph" && url.startsWith("https://graph.facebook.com/v23.0/me/permissions?")) {
        return new Response(JSON.stringify({ data: INTEGRATION_PROVIDER_CONFIG.instagram_graph.scopes.map((permission) => ({
          permission, status: "granted",
        })) }), { status: 200 });
      }
      if (url.startsWith("https://graph.facebook.com/v23.0/me?")) {
        return new Response(JSON.stringify({ id: `${provider}-account-fixture`, name: `${provider} fixture` }), { status: 200 });
      }
      if (provider === "whatsapp_cloud" && url.startsWith("https://graph.facebook.com/v23.0/debug_token?")) {
        return new Response(JSON.stringify({ data: { granular_scopes: [
          { scope: "whatsapp_business_management", target_ids: ["fixture-waba"] },
        ] } }), { status: 200 });
      }
      if (provider === "whatsapp_cloud" && url.startsWith("https://graph.facebook.com/v23.0/fixture-waba/phone_numbers?")) {
        return new Response(JSON.stringify({ data: [{ display_phone_number: "+34 600 000 001", verified_name: "Fixture" }] }),
          { status: 200 });
      }
      if (provider === "whatsapp_cloud" && url === "https://graph.facebook.com/v23.0/fixture-waba/subscribed_apps") {
        return new Response(JSON.stringify({ success: true }), { status: 200 });
      }
      if (url.startsWith("https://open.tiktokapis.com/v2/user/info/")) {
        return new Response(JSON.stringify({ data: { user: { open_id: "tiktok-user-fixture", display_name: "TikTok fixture" } } }), { status: 200 });
      }
      if (url === "https://oauth2.googleapis.com/revoke"
        || url.startsWith("https://graph.facebook.com/v23.0/me/permissions")
        || url === "https://open.tiktokapis.com/v2/oauth/revoke/") {
        return new Response(null, { status: 200 });
      }
      throw new Error(`Unexpected mocked provider URL: ${url}`);
    };

    const token = await exchangeIntegrationCode(provider, "fixture-authorization-code", verifier, fetcher);
    assert.equal(token.accessToken, `fixture-access-${provider}`);
    assert.equal(token.refreshToken, `fixture-refresh-${provider}`);
    assert.ok(token.externalAccountId);
    assert.ok(token.accountName);
    assert.ok(token.expiresAt);
    if (provider === "microsoft_graph") {
      for (const [status, error, expected] of [
        [400, "invalid_grant", "INTEGRATION_TOKEN_EXPIRED"],
        [401, "invalid_client", "INTEGRATION_NOT_CONFIGURED"],
        [429, "temporarily_unavailable", "OUTLOOK_REFRESH_UNAVAILABLE"],
        [503, "temporarily_unavailable", "OUTLOOK_REFRESH_UNAVAILABLE"],
      ] as const) {
        let attempts = 0;
        await assert.rejects(refreshIntegrationAccessToken(provider, "synthetic-refresh", async (_input, init) => {
          attempts++;
          assert.equal(init?.redirect, "error");
          return new Response(JSON.stringify({ error, error_description: "PRIVATE_SENTINEL" }), { status });
        }), (caught: unknown) => {
          assert.equal((caught as { code: string }).code, expected);
          assert.equal(String(caught).includes("PRIVATE_SENTINEL"), false);
          return true;
        });
        assert.equal(attempts, 1, "Refresh has no automatic retry");
      }
      await assert.rejects(refreshIntegrationAccessToken(provider, "synthetic-refresh", async () => {
        throw new Error("PRIVATE_NETWORK_SENTINEL");
      }), { code: "OUTLOOK_REFRESH_UNAVAILABLE" });
      for (const body of ["invalid json", "{}"]) {
        await assert.rejects(refreshIntegrationAccessToken(provider, "synthetic-refresh", async () =>
          new Response(body, { status: 200 })), { code: "OUTLOOK_REFRESH_UNAVAILABLE" });
      }
    }
    if (provider === "instagram_graph") {
      assert.equal(token.externalAccountId, "fixture-instagram-business-account",
        "Instagram webhook ownership is bound to the linked Instagram business account, not the Facebook user");
      assert.equal(token.accountName, "fixture_brand");
      assert.deepEqual(token.grantedScopes, [...INTEGRATION_PROVIDER_CONFIG.instagram_graph.scopes],
        "Instagram access is accepted only when Meta confirms every required permission as granted");
      const deniedPermissionFetcher: typeof fetch = async (input) => {
        const url = String(input);
        if (url === config.tokenUrl) {
          return new Response(JSON.stringify({ access_token: "fixture-access-instagram-denied" }), { status: 200 });
        }
        if (url.startsWith("https://graph.facebook.com/v23.0/me/accounts?")) {
          return new Response(JSON.stringify({ data: [{
            instagram_business_account: { id: "fixture-instagram-business-account", username: "fixture_brand" },
          }] }), { status: 200 });
        }
        if (url.startsWith("https://graph.facebook.com/v23.0/me/permissions?")) {
          return new Response(JSON.stringify({ data: INTEGRATION_PROVIDER_CONFIG.instagram_graph.scopes
            .slice(1).map((permission) => ({ permission, status: "granted" })) }), { status: 200 });
        }
        throw new Error("Unexpected request while testing denied Instagram permissions");
      };
      await assert.rejects(
        () => exchangeIntegrationCode("instagram_graph", "fixture-code-with-missing-permission", null, deniedPermissionFetcher),
        { code: "INSTAGRAM_PERMISSION_REQUIRED" },
        "Instagram connection cannot activate when Meta has not granted every inbound-message permission",
      );
    }
    if (provider === "microsoft_graph") {
      assert.deepEqual(token.grantedScopes, ["User.Read", "Mail.Read", "Calendars.ReadWrite"]);
    }
    const encrypted = encryptProviderToken(token.accessToken, provider);
    assert.notEqual(encrypted.ciphertext, token.accessToken);
    assert.equal(decryptProviderToken(encrypted.ciphertext, encrypted.iv, encrypted.tag, provider), token.accessToken);
    assert.ok(calls.includes(config.tokenUrl));

    if (provider === "microsoft_graph") {
      await assert.rejects(
        revokeIntegrationProviderToken(provider, token.accessToken, fetcher),
        { code: "INTEGRATION_REVOKE_MANUAL" },
        "Microsoft revocation is reported as a manual provider action, not falsely marked complete",
      );
    } else {
      await revokeIntegrationProviderToken(provider, token.accessToken, fetcher);
      assert.ok(calls.length >= 3, `${provider} authorization, profile, and revocation use the mocked transport`);
    }
  }

  const whatsappConfig = INTEGRATION_PROVIDER_CONFIG.whatsapp_cloud;
  for (const name of whatsappConfig.env) delete process.env[name];
  assert.deepEqual(integrationConfigMissing("whatsapp_cloud"), [
    "META_APP_ID", "META_APP_SECRET", "WHATSAPP_REDIRECT_URI",
  ], "WhatsApp reports exact missing Secret names without exposing their values");
  assert.throws(
    () => startIntegrationAuthorization("whatsapp_cloud", "fixture-whatsapp-state"),
    { code: "INTEGRATION_NOT_CONFIGURED" },
    "WhatsApp OAuth cannot start while Meta configuration is missing",
  );

  const rawWebhookBody = Buffer.from('{"object":"whatsapp_business_account","entry":[]}', "utf8");
  const appSecretFixture = "offline-meta-app-secret-fixture";
  const validSignature = `sha256=${createHmac("sha256", appSecretFixture).update(rawWebhookBody).digest("hex")}`;
  assert.equal(verifyMetaWebhookSignature(rawWebhookBody, validSignature, appSecretFixture), true,
    "Meta HMAC SHA-256 signatures are checked against the exact raw request bytes");
  assert.equal(verifyMetaWebhookSignature(Buffer.from(`${rawWebhookBody.toString()} `), validSignature, appSecretFixture), false,
    "a valid signature cannot be replayed against a modified body");
  assert.equal(verifyMetaWebhookSignature(rawWebhookBody, validSignature, "different-secret-fixture"), false);
  assert.equal(verifyMetaWebhookSignature(rawWebhookBody, "sha256=invalid", appSecretFixture), false);
  assert.equal(verifyMetaWebhookSignature(rawWebhookBody, validSignature, null), false,
    "missing app secret fails closed");

  const calendarFetch: typeof fetch = async (input, init) => {
    const url = String(input);
    assert.equal(new Headers(init?.headers).get("Authorization"), "Bearer fixture-calendar-token");
    if (url === "https://graph.microsoft.com/v1.0/me/calendar?$select=id,name") {
      assert.equal(init?.method, "GET");
      assert.equal(init?.body, undefined);
      return new Response(JSON.stringify({ id: "calendar-fixture" }), { status: 200 });
    }
    if (url.startsWith("https://graph.microsoft.com/v1.0/me/calendarView?")) {
      assert.equal(init?.method, "GET");
      assert.equal(init?.body, undefined);
      return new Response(JSON.stringify({ value: [{
        id: "event-fixture",
        subject: "Calendar read fixture",
        start: { dateTime: "2026-11-09T10:00:00", timeZone: "UTC" },
        end: { dateTime: "2026-11-09T10:30:00", timeZone: "UTC" },
        showAs: "busy",
        isAllDay: false,
        location: { displayName: "Online" },
      }] }), { status: 200 });
    }
    if (url === "https://graph.microsoft.com/v1.0/me/events") {
      assert.equal(init?.method, "POST");
      const payload = JSON.parse(String(init?.body));
      assert.equal(payload.transactionId, "860e24f3-3a9a-4d7e-8990-2f52addc7890");
      return new Response(JSON.stringify({
        id: "created-fixture",
        subject: payload.subject,
        start: { dateTime: payload.start.dateTime, timeZone: "UTC" },
        end: { dateTime: payload.end.dateTime, timeZone: "UTC" },
      }), { status: 201 });
    }
    throw new Error(`Unexpected calendar fixture URL: ${url}`);
  };
  const calendarCheck = await verifyMicrosoftCapability(
    "fixture-calendar-token",
    "outlook_calendar",
    ["Calendars.ReadWrite"],
    calendarFetch,
  );
  assert.equal(calendarCheck.status, "connected", "Calendar requires granted scope plus a successful Graph read probe");
  const deniedCheck = await verifyMicrosoftCapability(
    "fixture-calendar-token",
    "outlook_calendar",
    ["Calendars.Read"],
    calendarFetch,
  );
  assert.equal(deniedCheck.status, "reconnect_required");
  assert.equal(deniedCheck.errorCode, "OUTLOOK_CALENDAR_PERMISSION_REQUIRED");
  const calendarEvents = await listMicrosoftCalendarEvents(
    "fixture-calendar-token",
    "2026-11-09T00:00:00.000Z",
    "2026-11-16T00:00:00.000Z",
    calendarFetch,
  );
  assert.equal(calendarEvents[0]?.showAs, "busy");
  assert.equal(calendarEvents[0]?.startDateTime, "2026-11-09T10:00:00.000Z");
  const createdCalendarEvent = await createMicrosoftCalendarEvent("fixture-calendar-token", {
    subject: "Confirmed calendar fixture",
    startDateTime: "2026-11-09T10:00:00.000Z",
    endDateTime: "2026-11-09T10:30:00.000Z",
    timeZone: "UTC",
    idempotencyKey: "860e24f3-3a9a-4d7e-8990-2f52addc7890",
  }, calendarFetch);
  assert.equal(createdCalendarEvent.id, "created-fixture");

  for (const name of INTEGRATION_PROVIDER_CONFIG.microsoft_graph.env) delete process.env[name];
  assert.deepEqual(
    integrationConfigMissing("microsoft_graph"),
    ["MS_CLIENT_ID", "MS_CLIENT_SECRET", "MS_REDIRECT_URI"],
    "Microsoft OAuth reports the exact Replit Secret names without values",
  );
  process.env.MS_CLIENT_ID = "fixture-client";
  process.env.MS_CLIENT_SECRET = "fixture-client-secret";
  process.env.MS_REDIRECT_URI = "https://oauth.fixture.invalid/wrong-callback";
  assert.deepEqual(integrationConfigMissing("microsoft_graph"), ["MS_REDIRECT_URI"],
    "a malformed redirect URI is treated as missing configuration");

  const previousFetch = globalThis.fetch;
  globalThis.fetch = (async () => new Response(JSON.stringify({ error: "raw-provider-secret" }), { status: 401 })) as typeof fetch;
  try {
    await assert.rejects(
      exchangeIntegrationCode("google_calendar", "bad-code", "fixture-verifier"),
      (error: unknown) => {
        assert.equal((error as { code?: string }).code, "GOOGLE_CALENDAR_OAUTH_FAILED");
        assert.equal((error as Error).message.includes("raw-provider-secret"), false);
        return true;
      },
      "provider response bodies are reduced to a sanitized error code",
    );
  } finally {
    globalThis.fetch = previousFetch;
    for (const [name, value] of previousEnvironment) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
    if (previousSessionSecret === undefined) delete process.env.SESSION_SECRET;
    else process.env.SESSION_SECRET = previousSessionSecret;
  }

  console.log("PASS: mocked provider OAuth/configuration and revocation checks; WhatsApp Meta signature verification is covered offline and fails closed without a secret.");
}

void main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
