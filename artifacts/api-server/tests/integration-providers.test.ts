import assert from "node:assert/strict";
import {
  decryptProviderToken,
  encryptProviderToken,
  exchangeIntegrationCode,
  INTEGRATION_PROVIDER_CONFIG,
  integrationConfigMissing,
  revokeIntegrationProviderToken,
  startIntegrationAuthorization,
} from "../src/lib/integrationProviders";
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
      assert.equal(scopes.includes("Mail.Send"), false, "Outlook authorization never requests send permission");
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
        }), { status: 200, headers: { "content-type": "application/json" } });
      }
      if (url.startsWith("https://graph.microsoft.com/v1.0/me?")) {
        return new Response(JSON.stringify({ id: "ms-user-fixture", displayName: "Microsoft fixture" }), { status: 200 });
      }
      if (url === "https://openidconnect.googleapis.com/v1/userinfo") {
        return new Response(JSON.stringify({ sub: "google-user-fixture", email: "calendar@example.test" }), { status: 200 });
      }
      if (url.startsWith("https://graph.facebook.com/v23.0/me?")) {
        return new Response(JSON.stringify({ id: `${provider}-account-fixture`, name: `${provider} fixture` }), { status: 200 });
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

  console.log("PASS: mocked Outlook, Google Calendar, WhatsApp, Instagram, and TikTok OAuth configuration, PKCE policy, server-side exchange, token encryption, and revocation behavior; Microsoft remote revocation is explicitly manual.");
}

void main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
