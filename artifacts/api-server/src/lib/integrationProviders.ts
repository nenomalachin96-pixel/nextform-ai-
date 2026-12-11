import { createHash, randomBytes } from "node:crypto";
import type { AppIntegrationProvider } from "@workspace/db";
import { decryptIntegrationValue, encryptIntegrationValue } from "./integrationSecurity";

const MICROSOFT_AUTH_SCOPES = ["openid", "profile", "email", "offline_access", "User.Read"] as const;

export const MICROSOFT_CAPABILITY_SCOPES = {
  email: [...MICROSOFT_AUTH_SCOPES, "Mail.Read", "Mail.Send"],
  outlook_calendar: [...MICROSOFT_AUTH_SCOPES, "Calendars.ReadWrite"],
} as const;

export const INTEGRATION_PROVIDER_CONFIG = {
  microsoft_graph: {
    label: "Microsoft Graph",
    env: ["MS_CLIENT_ID", "MS_CLIENT_SECRET", "MS_REDIRECT_URI"],
    redirectPath: "/api/integration-hub/oauth/callback",
    scopes: [...MICROSOFT_CAPABILITY_SCOPES.email],
    authUrl: "https://login.microsoftonline.com/common/oauth2/v2.0/authorize",
    tokenUrl: "https://login.microsoftonline.com/common/oauth2/v2.0/token",
    usesPkce: true,
  },
  google_calendar: {
    label: "Google Calendar",
    env: ["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET", "GOOGLE_REDIRECT_URI"],
    redirectPath: "/api/integration-hub/oauth/callback",
    scopes: ["openid", "email", "https://www.googleapis.com/auth/calendar.events.readonly"],
    authUrl: "https://accounts.google.com/o/oauth2/v2/auth",
    tokenUrl: "https://oauth2.googleapis.com/token",
    usesPkce: true,
  },
  whatsapp_cloud: {
    label: "WhatsApp Cloud API",
    env: ["META_APP_ID", "META_APP_SECRET", "WHATSAPP_REDIRECT_URI"],
    redirectPath: "/api/integration-hub/oauth/callback",
    // Meta requires both permissions for inbound message webhooks and Business asset access;
    // the app still exposes no outbound WhatsApp send operation.
    scopes: ["whatsapp_business_management", "whatsapp_business_messaging"],
    authUrl: "https://www.facebook.com/v23.0/dialog/oauth",
    tokenUrl: "https://graph.facebook.com/v23.0/oauth/access_token",
    usesPkce: false,
  },
  instagram_graph: {
    label: "Instagram Graph API",
    env: ["META_APP_ID", "META_APP_SECRET", "INSTAGRAM_GRAPH_REDIRECT_URI"],
    redirectPath: "/api/integration-hub/oauth/callback",
    // Facebook Login for Business only accepts permissions added to the app's Instagram use case;
    // pages_manage_metadata is not offered there. Insights also enables Business Discovery lookups.
    scopes: ["instagram_basic", "instagram_manage_insights", "instagram_manage_messages", "pages_show_list", "pages_read_engagement", "business_management"],
    authUrl: "https://www.facebook.com/v23.0/dialog/oauth",
    tokenUrl: "https://graph.facebook.com/v23.0/oauth/access_token",
    usesPkce: false,
  },
  tiktok_business: {
    label: "TikTok Business API",
    env: ["TIKTOK_CLIENT_KEY", "TIKTOK_CLIENT_SECRET", "TIKTOK_REDIRECT_URI"],
    redirectPath: "/api/integration-hub/oauth/callback",
    scopes: ["user.info.basic"],
    authUrl: "https://www.tiktok.com/v2/auth/authorize/",
    tokenUrl: "https://open.tiktokapis.com/v2/oauth/token/",
    usesPkce: true,
  },
} satisfies Record<AppIntegrationProvider, {
  label: string;
  env: readonly string[];
  redirectPath: string;
  scopes: readonly string[];
  authUrl: string;
  tokenUrl: string;
  usesPkce: boolean;
}>;

export function integrationConfigMissing(provider: AppIntegrationProvider): string[] {
  const config = INTEGRATION_PROVIDER_CONFIG[provider];
  const missing = config.env.filter((name) => !process.env[name]?.trim());
  const redirectName = config.env.at(-1)!;
  const redirect = process.env[redirectName]?.trim();
  if (!redirect) return missing;
  try {
    const url = new URL(redirect);
    const localHttp = process.env.NODE_ENV !== "production" &&
      url.protocol === "http:" && ["localhost", "127.0.0.1"].includes(url.hostname);
    if ((!localHttp && url.protocol !== "https:") || url.pathname !== config.redirectPath || url.search || url.hash) {
      if (!missing.includes(redirectName)) missing.push(redirectName);
    }
  } catch {
    if (!missing.includes(redirectName)) missing.push(redirectName);
  }
  return missing;
}

export function startIntegrationAuthorization(
  provider: AppIntegrationProvider,
  state: string,
  requestedScopes: readonly string[] = INTEGRATION_PROVIDER_CONFIG[provider].scopes,
) {
  const config = INTEGRATION_PROVIDER_CONFIG[provider];
  const missing = integrationConfigMissing(provider);
  if (missing.length) throw Object.assign(new Error("INTEGRATION_NOT_CONFIGURED"), {
    code: "INTEGRATION_NOT_CONFIGURED",
    missingSecrets: missing,
  });
  const clientId = process.env[config.env[0]]!.trim();
  const redirectUri = process.env[config.env.at(-1)!]!.trim();
  const verifier = config.usesPkce ? randomBytes(48).toString("base64url") : null;
  const url = new URL(config.authUrl);
  url.searchParams.set("client_id", clientId);
  url.searchParams.set("redirect_uri", redirectUri);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("scope", provider === "tiktok_business" ? requestedScopes.join(",") : requestedScopes.join(" "));
  url.searchParams.set("state", state);
  if (provider === "microsoft_graph") {
    url.searchParams.set("response_mode", "query");
    // Always show the account picker: otherwise Microsoft silently reuses whatever
    // account is signed in in the browser, and mail goes out from the wrong address.
    url.searchParams.set("prompt", "select_account");
  }
  if (provider === "google_calendar") {
    url.searchParams.set("access_type", "offline");
    url.searchParams.set("include_granted_scopes", "true");
    url.searchParams.set("prompt", "consent");
  }
  if (provider === "tiktok_business") {
    url.searchParams.set("client_key", clientId);
    url.searchParams.delete("client_id");
  }
  if (verifier) {
    const challenge = Buffer.from(awaitDigest(verifier)).toString("base64url").replace(/=+$/g, "");
    url.searchParams.set("code_challenge", challenge);
    url.searchParams.set("code_challenge_method", "S256");
  }
  return { authorizationUrl: url.toString(), verifier };
}

function awaitDigest(value: string): Uint8Array {
  // SHA-256 from node:crypto is synchronous and keeps the verifier out of browser storage.
  return createHash("sha256").update(value, "utf8").digest();
}

export type OAuthTokenResponse = {
  accessToken: string;
  refreshToken: string | null;
  expiresAt: Date | null;
  externalAccountId: string | null;
  accountName: string | null;
  grantedScopes: string[];
};

type Fetcher = typeof fetch;

function safeError(provider: AppIntegrationProvider): Error {
  return Object.assign(new Error("INTEGRATION_PROVIDER_ERROR"), { code: `${provider.toUpperCase()}_PROVIDER_ERROR` });
}

async function fetchJson(fetcher: Fetcher, url: string, init: RequestInit, provider: AppIntegrationProvider): Promise<Record<string, unknown>> {
  let response: Response;
  try {
    response = await fetcher(url, { ...init, signal: AbortSignal.timeout(10_000) });
    const value: unknown = await response.json();
    if (!response.ok || !value || typeof value !== "object" || Array.isArray(value)) throw safeError(provider);
    return value as Record<string, unknown>;
  } catch {
    throw safeError(provider);
  }
}

function tokenError(provider: AppIntegrationProvider): Error {
  return Object.assign(new Error("INTEGRATION_OAUTH_FAILED"), { code: `${provider.toUpperCase()}_OAUTH_FAILED` });
}

function parseExpiry(value: unknown): Date | null {
  const seconds = Number(value);
  return Number.isFinite(seconds) && seconds > 0 ? new Date(Date.now() + seconds * 1000) : null;
}

function tokenValue(token: Record<string, unknown>, name: string): unknown {
  if (token[name] !== undefined) return token[name];
  return token.data && typeof token.data === "object"
    ? (token.data as Record<string, unknown>)[name] : undefined;
}

export async function probeIntegrationConnection(
  provider: AppIntegrationProvider,
  accessToken: string,
  fetcher: Fetcher = fetch,
): Promise<{ externalAccountId: string; accountName: string | null }> {
  let profile: Record<string, unknown>;
  if (provider === "microsoft_graph") {
    profile = await fetchJson(fetcher, "https://graph.microsoft.com/v1.0/me?$select=id,displayName,mail,userPrincipalName", {
      headers: { Authorization: `Bearer ${accessToken}` },
    }, provider);
    const id = typeof profile.id === "string" ? profile.id : "";
    if (!id) throw safeError(provider);
    return {
      externalAccountId: id,
      accountName: typeof profile.displayName === "string" ? profile.displayName
        : typeof profile.mail === "string" ? profile.mail
          : typeof profile.userPrincipalName === "string" ? profile.userPrincipalName : null,
    };
  }
  if (provider === "google_calendar") {
    profile = await fetchJson(fetcher, "https://openidconnect.googleapis.com/v1/userinfo", {
      headers: { Authorization: `Bearer ${accessToken}` },
    }, provider);
    const id = typeof profile.sub === "string" ? profile.sub : "";
    if (!id) throw safeError(provider);
    return { externalAccountId: id, accountName: typeof profile.email === "string" ? profile.email : null };
  }
  if (provider === "instagram_graph") {
    profile = await fetchJson(fetcher,
      "https://graph.facebook.com/v23.0/me/accounts?fields=id,name,instagram_business_account{id,username}",
      { headers: { Authorization: `Bearer ${accessToken}` } }, provider);
    const pages = Array.isArray(profile.data) ? profile.data : [];
    const instagramAccounts = pages.flatMap((page) => {
      if (!page || typeof page !== "object" || Array.isArray(page)) return [];
      const account = (page as Record<string, unknown>).instagram_business_account;
      if (!account || typeof account !== "object" || Array.isArray(account)) return [];
      const id = typeof (account as Record<string, unknown>).id === "string"
        ? String((account as Record<string, unknown>).id) : "";
      if (!id) return [];
      return [{
        id,
        username: typeof (account as Record<string, unknown>).username === "string"
          ? String((account as Record<string, unknown>).username) : null,
      }];
    });
    if (instagramAccounts.length !== 1) {
      throw Object.assign(new Error("INSTAGRAM_ACCOUNT_SELECTION_REQUIRED"), {
        code: instagramAccounts.length ? "INSTAGRAM_ACCOUNT_SELECTION_REQUIRED" : "INSTAGRAM_BUSINESS_ACCOUNT_REQUIRED",
      });
    }
    return {
      externalAccountId: instagramAccounts[0]!.id,
      accountName: instagramAccounts[0]!.username,
    };
  }
  if (provider === "whatsapp_cloud") {
    return discoverWhatsAppBusinessAccount(accessToken, fetcher);
  }
  profile = await fetchJson(fetcher, "https://open.tiktokapis.com/v2/user/info/?fields=open_id,display_name", {
    headers: { Authorization: `Bearer ${accessToken}` },
  }, provider);
  const userData = profile.data && typeof profile.data === "object"
    ? (profile.data as Record<string, unknown>).user : undefined;
  const user = userData && typeof userData === "object" ? userData as Record<string, unknown> : profile;
  const id = typeof user.open_id === "string" ? user.open_id : "";
  if (!id) throw safeError(provider);
  return { externalAccountId: id, accountName: typeof user.display_name === "string" ? user.display_name : null };
}

/**
 * Finds the WhatsApp Business Account the user granted, names it after its phone number and
 * subscribes the app to its webhooks. Meta sends that account id as entry.id in message webhooks.
 */
async function discoverWhatsAppBusinessAccount(
  accessToken: string,
  fetcher: Fetcher,
  selectedAccountId: string | null = null,
): Promise<{ externalAccountId: string; accountName: string | null }> {
  const provider = "whatsapp_cloud" as const;
  const appId = process.env.META_APP_ID?.trim();
  const appSecret = process.env.META_APP_SECRET?.trim();
  if (!appId || !appSecret) throw safeError(provider);
  const step = <T>(code: string, promise: Promise<T>) => promise.catch(() => {
    throw Object.assign(new Error(code), { code });
  });
  const debug = await step("WHATSAPP_TOKEN_INSPECTION_FAILED", fetchJson(fetcher,
    `https://graph.facebook.com/v23.0/debug_token?input_token=${encodeURIComponent(accessToken)}`
      + `&access_token=${encodeURIComponent(`${appId}|${appSecret}`)}`, {}, provider));
  const data = debug.data && typeof debug.data === "object" && !Array.isArray(debug.data)
    ? debug.data as Record<string, unknown> : {};
  const granular = Array.isArray(data.granular_scopes) ? data.granular_scopes : [];
  const accountIds = [...new Set(granular.flatMap((item) => {
    if (!item || typeof item !== "object" || Array.isArray(item)) return [];
    const row = item as Record<string, unknown>;
    if (row.scope !== "whatsapp_business_management" && row.scope !== "whatsapp_business_messaging") return [];
    return Array.isArray(row.target_ids) ? row.target_ids.filter((id): id is string => typeof id === "string" && !!id) : [];
  }))];
  // Meta omits target_ids when the user grants access to all accounts; an operator can then name
  // the account explicitly. With several granted accounts the configured one picks among them.
  const configured = process.env.WHATSAPP_BUSINESS_ACCOUNT_ID?.trim() || null;
  // An account picked in Embedded Signup must be one the token was actually granted for.
  const accountId = selectedAccountId
    ? accountIds.includes(selectedAccountId) ? selectedAccountId : null
    : configured && (!accountIds.length || accountIds.includes(configured))
      ? configured : accountIds.length === 1 ? accountIds[0]! : null;
  if (!accountId) {
    const code = accountIds.length ? "WHATSAPP_ACCOUNT_SELECTION_REQUIRED" : "WHATSAPP_BUSINESS_ACCOUNT_REQUIRED";
    throw Object.assign(new Error(code), { code });
  }
  const auth = { headers: { Authorization: `Bearer ${accessToken}` } };
  const phones = await step("WHATSAPP_PHONE_NUMBERS_FAILED", fetchJson(fetcher,
    `https://graph.facebook.com/v23.0/${encodeURIComponent(accountId)}/phone_numbers?fields=id,display_phone_number,verified_name`,
    auth, provider));
  const first = Array.isArray(phones.data) ? phones.data[0] as Record<string, unknown> | undefined : undefined;
  const phone = typeof first?.display_phone_number === "string" ? first.display_phone_number : null;
  const name = typeof first?.verified_name === "string" ? first.verified_name : null;
  // Subscribing is idempotent; without it Meta sends no message webhooks for this account.
  await step("WHATSAPP_WEBHOOK_SUBSCRIPTION_FAILED", fetchJson(fetcher,
    `https://graph.facebook.com/v23.0/${encodeURIComponent(accountId)}/subscribed_apps`,
    { method: "POST", ...auth }, provider));
  return {
    externalAccountId: accountId,
    accountName: name && phone ? `${name} (${phone})` : name ?? phone,
  };
}

/**
 * Completes WhatsApp Embedded Signup (including WhatsApp Business app coexistence): the code
 * returned by the Meta JS SDK is exchanged without a redirect URI, and the account the user
 * picked is accepted only if the token was granted for it.
 */
export async function exchangeWhatsAppEmbeddedSignupCode(
  code: string,
  selectedAccountId: string | null,
  fetcher: Fetcher = fetch,
): Promise<OAuthTokenResponse> {
  const provider = "whatsapp_cloud" as const;
  const appId = process.env.META_APP_ID?.trim();
  const appSecret = process.env.META_APP_SECRET?.trim();
  if (!appId || !appSecret) {
    throw Object.assign(new Error("INTEGRATION_NOT_CONFIGURED"), { code: "INTEGRATION_NOT_CONFIGURED" });
  }
  const fields = new URLSearchParams({ client_id: appId, client_secret: appSecret, code });
  const token = await fetchJson(fetcher, `https://graph.facebook.com/v23.0/oauth/access_token?${fields.toString()}`,
    {}, provider).catch(() => { throw tokenError(provider); });
  const accessToken = typeof token.access_token === "string" ? token.access_token : "";
  if (!accessToken) throw tokenError(provider);
  const profile = await discoverWhatsAppBusinessAccount(accessToken, fetcher, selectedAccountId);
  return {
    accessToken,
    refreshToken: null,
    expiresAt: parseExpiry(token.expires_in),
    externalAccountId: profile.externalAccountId,
    accountName: profile.accountName,
    grantedScopes: [...INTEGRATION_PROVIDER_CONFIG.whatsapp_cloud.scopes],
  };
}

export async function exchangeIntegrationCode(
  provider: AppIntegrationProvider,
  code: string,
  verifier: string | null,
  fetcher: Fetcher = fetch,
): Promise<OAuthTokenResponse> {
  if (integrationConfigMissing(provider).length) {
    throw Object.assign(new Error("INTEGRATION_NOT_CONFIGURED"), { code: "INTEGRATION_NOT_CONFIGURED" });
  }
  const config = INTEGRATION_PROVIDER_CONFIG[provider];
  const [clientIdName, clientSecretName] = config.env;
  const clientId = process.env[clientIdName]!.trim();
  const clientSecret = process.env[clientSecretName]!.trim();
  const redirectUri = process.env[config.env.at(-1)!]!.trim();
  const fields = new URLSearchParams({
    client_id: clientId,
    client_secret: clientSecret,
    grant_type: provider === "tiktok_business" ? "authorization_code" : "authorization_code",
    code,
    redirect_uri: redirectUri,
  });
  if (provider === "tiktok_business") {
    fields.set("client_key", clientId);
    fields.delete("client_id");
  }
  if (verifier && config.usesPkce) fields.set("code_verifier", verifier);
  const token = await fetchJson(
    fetcher,
    config.tokenUrl,
    { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: fields },
    provider,
  ).catch(() => { throw tokenError(provider); });
  const accessToken = typeof tokenValue(token, "access_token") === "string" ? String(tokenValue(token, "access_token")) : "";
  if (!accessToken) throw tokenError(provider);
  const profile = await probeIntegrationConnection(provider, accessToken, fetcher);
  const refreshValue = tokenValue(token, "refresh_token");
  const refreshToken = typeof refreshValue === "string" ? refreshValue : null;
  const scopeValue = tokenValue(token, "scope");
  let grantedScopes = typeof scopeValue === "string"
    ? [...new Set(scopeValue.split(/\s+/).map((scope) => scope.trim()).filter(Boolean))]
    : [];
  if (provider === "instagram_graph") {
    const permissions = await fetchJson(fetcher,
      "https://graph.facebook.com/v23.0/me/permissions?fields=permission,status",
      { headers: { Authorization: `Bearer ${accessToken}` } }, provider);
    const rows = Array.isArray(permissions.data) ? permissions.data : [];
    grantedScopes = [...new Set(rows.flatMap((row) => {
      if (!row || typeof row !== "object" || Array.isArray(row)) return [];
      const permission = (row as Record<string, unknown>).permission;
      return typeof permission === "string" && (row as Record<string, unknown>).status === "granted"
        ? [permission] : [];
    }))];
    const missing = INTEGRATION_PROVIDER_CONFIG.instagram_graph.scopes.filter((scope) => !grantedScopes.includes(scope));
    if (missing.length) {
      throw Object.assign(new Error("INSTAGRAM_PERMISSION_REQUIRED"), {
        code: "INSTAGRAM_PERMISSION_REQUIRED",
      });
    }
  }
  return {
    accessToken,
    refreshToken,
    expiresAt: parseExpiry(tokenValue(token, "expires_in")),
    externalAccountId: profile.externalAccountId,
    accountName: profile.accountName,
    grantedScopes,
  };
}

export async function refreshIntegrationAccessToken(
  provider: AppIntegrationProvider,
  refreshToken: string,
  fetcher: Fetcher = fetch,
): Promise<{ accessToken: string; refreshToken: string | null; expiresAt: Date | null }> {
  if (integrationConfigMissing(provider).length) {
    throw Object.assign(new Error("INTEGRATION_NOT_CONFIGURED"), { code: "INTEGRATION_NOT_CONFIGURED" });
  }
  const config = INTEGRATION_PROVIDER_CONFIG[provider];
  const [clientIdName, clientSecretName] = config.env;
  const clientId = process.env[clientIdName]!.trim();
  const clientSecret = process.env[clientSecretName]!.trim();
  const fields = new URLSearchParams({
    grant_type: "refresh_token",
    refresh_token: refreshToken,
  });
  if (provider === "tiktok_business") {
    fields.set("client_key", clientId);
    fields.set("client_secret", clientSecret);
  } else {
    fields.set("client_id", clientId);
    fields.set("client_secret", clientSecret);
  }
  let token: Record<string, unknown>;
  if (provider === "microsoft_graph") {
    const failure = (code: string) => Object.assign(new Error(code), { code });
    let response: Response;
    try {
      response = await fetcher(config.tokenUrl, {
        method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: fields,
        signal: AbortSignal.timeout(10_000), redirect: "error",
      });
    } catch { throw failure("OUTLOOK_REFRESH_UNAVAILABLE"); }
    let value: unknown;
    try { value = await response.json(); } catch { throw failure("OUTLOOK_REFRESH_UNAVAILABLE"); }
    const body = value && typeof value === "object" && !Array.isArray(value)
      ? value as Record<string, unknown> : {};
    if (!response.ok) {
      if (response.status === 400 && body.error === "invalid_grant") throw failure("INTEGRATION_TOKEN_EXPIRED");
      if (body.error === "invalid_client" || body.error === "unauthorized_client") throw failure("INTEGRATION_NOT_CONFIGURED");
      throw failure("OUTLOOK_REFRESH_UNAVAILABLE");
    }
    token = body;
  } else {
    token = await fetchJson(fetcher, config.tokenUrl, {
      method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: fields,
    }, provider).catch(() => { throw tokenError(provider); });
  }
  const accessToken = tokenValue(token, "access_token");
  if (typeof accessToken !== "string" || !accessToken) {
    if (provider === "microsoft_graph") throw Object.assign(new Error("OUTLOOK_REFRESH_UNAVAILABLE"), { code: "OUTLOOK_REFRESH_UNAVAILABLE" });
    throw tokenError(provider);
  }
  const refreshed = tokenValue(token, "refresh_token");
  return {
    accessToken,
    refreshToken: typeof refreshed === "string" ? refreshed : null,
    expiresAt: parseExpiry(tokenValue(token, "expires_in")),
  };
}

export async function revokeIntegrationProviderToken(
  provider: AppIntegrationProvider,
  accessToken: string,
  fetcher: Fetcher = fetch,
): Promise<void> {
  if (provider === "microsoft_graph") {
    throw Object.assign(new Error("INTEGRATION_REVOKE_MANUAL"), { code: "INTEGRATION_REVOKE_MANUAL" });
  }
  let url: string;
  let body: URLSearchParams | undefined;
  let headers: Record<string, string> | undefined;
  if (provider === "google_calendar") {
    url = "https://oauth2.googleapis.com/revoke";
    body = new URLSearchParams({ token: accessToken });
    headers = { "Content-Type": "application/x-www-form-urlencoded" };
  } else if (provider === "tiktok_business") {
    url = "https://open.tiktokapis.com/v2/oauth/revoke/";
    body = new URLSearchParams({ client_key: process.env.TIKTOK_CLIENT_KEY?.trim() ?? "", token: accessToken });
    headers = { "Content-Type": "application/x-www-form-urlencoded" };
  } else {
    url = "https://graph.facebook.com/v23.0/me/permissions";
    body = new URLSearchParams({ access_token: accessToken });
    headers = { "Content-Type": "application/x-www-form-urlencoded" };
  }
  try {
    const response = await fetcher(url, { method: provider === "google_calendar" ? "POST" : "DELETE", headers, body, signal: AbortSignal.timeout(8_000) });
    if (!response.ok) throw safeError(provider);
  } catch {
    throw safeError(provider);
  }
}

export function encryptProviderToken(token: string, provider: AppIntegrationProvider) {
  return encryptIntegrationValue(token, `provider-token:${provider}`);
}

export function decryptProviderToken(
  ciphertext: string | null,
  iv: string | null,
  tag: string | null,
  provider: AppIntegrationProvider,
) {
  return decryptIntegrationValue(ciphertext, iv, tag, `provider-token:${provider}`);
}

export function encryptOAuthVerifier(verifier: string, provider: AppIntegrationProvider) {
  return encryptIntegrationValue(verifier, `oauth-verifier:${provider}`);
}

export function decryptOAuthVerifier(
  ciphertext: string | null,
  iv: string | null,
  tag: string | null,
  provider: AppIntegrationProvider,
) {
  return decryptIntegrationValue(ciphertext, iv, tag, `oauth-verifier:${provider}`);
}
