import {
  createCipheriv, createDecipheriv, createHash, hkdfSync, randomBytes,
} from "node:crypto";

export const META_CALLBACK_PATH = "/api/social/instagram/oauth/callback";
const GRAPH_API_VERSION = "v23.0";
const OAUTH_SCOPES = ["instagram_business_basic", "instagram_business_manage_insights"];

export const META_SECRET_NAMES = ["META_APP_ID", "META_APP_SECRET", "META_REDIRECT_URI"] as const;

export class MetaInstagramError extends Error {
  constructor(readonly code: string) {
    super(code);
    this.name = "MetaInstagramError";
  }
}

export interface InstagramTokenBundle {
  accessToken: string;
  expiresAt: Date;
}

export interface InstagramProfile {
  externalAccountId: string;
  accountName: string;
  accountType: string;
  metrics: Record<string, number>;
}

interface MetaConfig {
  appId: string;
  appSecret: string;
  redirectUri: string;
}

export function metaConfigMissing(): string[] {
  const missing = META_SECRET_NAMES.filter((name) => !process.env[name]?.trim());
  const redirect = process.env.META_REDIRECT_URI?.trim();
  if (redirect) {
    try {
      const url = new URL(redirect);
      const isLocalHttp = process.env.NODE_ENV !== "production" &&
        url.protocol === "http:" && ["localhost", "127.0.0.1"].includes(url.hostname);
      if ((!isLocalHttp && url.protocol !== "https:") ||
          url.pathname !== META_CALLBACK_PATH || url.search || url.hash) {
        if (!missing.includes("META_REDIRECT_URI")) missing.push("META_REDIRECT_URI");
      }
    } catch {
      if (!missing.includes("META_REDIRECT_URI")) missing.push("META_REDIRECT_URI");
    }
  }
  return [...missing];
}

function requireConfig(): MetaConfig {
  if (metaConfigMissing().length) throw new MetaInstagramError("META_NOT_CONFIGURED");
  return {
    appId: process.env.META_APP_ID!.trim(),
    appSecret: process.env.META_APP_SECRET!.trim(),
    redirectUri: process.env.META_REDIRECT_URI!.trim(),
  };
}

export function makeAuthorizationUrl(state: string): string {
  const config = requireConfig();
  const url = new URL("https://www.instagram.com/oauth/authorize");
  url.searchParams.set("client_id", config.appId);
  url.searchParams.set("redirect_uri", config.redirectUri);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("scope", OAUTH_SCOPES.join(","));
  url.searchParams.set("state", state);
  return url.toString();
}

function metaErrorCode(response: Response, body: any): string {
  const providerCode = Number(body?.error?.code);
  if (providerCode === 190 || response.status === 401) return "META_TOKEN_EXPIRED";
  if (providerCode === 10 || providerCode === 200 || response.status === 403) return "META_PERMISSION_REQUIRED";
  if (response.status >= 500) return "META_API_UNAVAILABLE";
  return "META_REQUEST_FAILED";
}

async function fetchJson<T>(url: URL | string, init: RequestInit, failureCode: string): Promise<T> {
  let response: Response;
  try {
    response = await fetch(url, { ...init, signal: AbortSignal.timeout(15_000) });
  } catch {
    throw new MetaInstagramError("META_API_UNAVAILABLE");
  }
  let body: any;
  try {
    body = await response.json();
  } catch {
    throw new MetaInstagramError(failureCode);
  }
  if (!response.ok || body?.error) throw new MetaInstagramError(metaErrorCode(response, body));
  return body as T;
}

function tokenExpiry(expiresIn: unknown): Date {
  const seconds = Number(expiresIn);
  if (!Number.isFinite(seconds) || seconds <= 0) throw new MetaInstagramError("META_TOKEN_EXPIRY_MISSING");
  return new Date(Date.now() + seconds * 1000);
}

export async function exchangeAuthorizationCode(code: string): Promise<InstagramTokenBundle> {
  const config = requireConfig();
  const form = new URLSearchParams({
    client_id: config.appId,
    client_secret: config.appSecret,
    grant_type: "authorization_code",
    redirect_uri: config.redirectUri,
    code,
  });
  const shortLived = await fetchJson<{ access_token?: string }>(
    "https://api.instagram.com/oauth/access_token",
    { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: form },
    "META_TOKEN_EXCHANGE_FAILED",
  );
  if (!shortLived.access_token) throw new MetaInstagramError("META_TOKEN_EXCHANGE_FAILED");

  const longLivedUrl = new URL("https://graph.instagram.com/access_token");
  longLivedUrl.searchParams.set("grant_type", "ig_exchange_token");
  longLivedUrl.searchParams.set("client_secret", config.appSecret);
  longLivedUrl.searchParams.set("access_token", shortLived.access_token);
  const longLived = await fetchJson<{ access_token?: string; expires_in?: number }>(
    longLivedUrl,
    { method: "GET" },
    "META_TOKEN_EXCHANGE_FAILED",
  );
  if (!longLived.access_token) throw new MetaInstagramError("META_TOKEN_EXCHANGE_FAILED");
  return { accessToken: longLived.access_token, expiresAt: tokenExpiry(longLived.expires_in) };
}

export async function refreshInstagramToken(accessToken: string): Promise<InstagramTokenBundle> {
  const url = new URL("https://graph.instagram.com/refresh_access_token");
  url.searchParams.set("grant_type", "ig_refresh_token");
  url.searchParams.set("access_token", accessToken);
  const refreshed = await fetchJson<{ access_token?: string; expires_in?: number }>(
    url, { method: "GET" }, "META_TOKEN_REFRESH_FAILED",
  );
  if (!refreshed.access_token) throw new MetaInstagramError("META_TOKEN_REFRESH_FAILED");
  return { accessToken: refreshed.access_token, expiresAt: tokenExpiry(refreshed.expires_in) };
}

export async function readInstagramProfile(accessToken: string): Promise<InstagramProfile> {
  const url = new URL(`https://graph.instagram.com/${GRAPH_API_VERSION}/me`);
  url.searchParams.set("fields", "user_id,username,account_type,followers_count,follows_count,media_count");
  const profile = await fetchJson<{
    user_id?: string | number;
    id?: string | number;
    username?: string;
    account_type?: string;
    followers_count?: number | string;
    follows_count?: number | string;
    media_count?: number | string;
  }>(url, { method: "GET", headers: { Authorization: `Bearer ${accessToken}` } }, "META_PROFILE_READ_FAILED");

  const accountType = profile.account_type?.toUpperCase();
  if (!["BUSINESS", "CREATOR", "MEDIA_CREATOR"].includes(accountType ?? "")) {
    throw new MetaInstagramError("INSTAGRAM_BUSINESS_OR_CREATOR_REQUIRED");
  }
  const externalAccountId = profile.user_id ?? profile.id;
  if (externalAccountId === undefined || !profile.username?.trim()) {
    throw new MetaInstagramError("META_PROFILE_INCOMPLETE");
  }
  const metrics: Record<string, number> = {};
  for (const [key, value] of Object.entries({
    followers: profile.followers_count,
    following: profile.follows_count,
    media: profile.media_count,
  })) {
    if (value !== undefined && Number.isFinite(Number(value))) metrics[key] = Number(value);
  }
  return {
    externalAccountId: String(externalAccountId),
    accountName: profile.username,
    accountType: accountType!,
    metrics,
  };
}

/**
 * Reads an Instagram professional account through the Facebook Graph API, using the
 * Facebook Login for Business token stored by the integration hub (instagram_graph).
 */
export async function readInstagramGraphProfile(accessToken: string, instagramAccountId: string): Promise<InstagramProfile> {
  if (!/^\d{1,40}$/.test(instagramAccountId)) throw new MetaInstagramError("META_PROFILE_INCOMPLETE");
  const url = new URL(`https://graph.facebook.com/${GRAPH_API_VERSION}/${instagramAccountId}`);
  url.searchParams.set("fields", "id,username,followers_count,follows_count,media_count");
  const profile = await fetchJson<{
    id?: string | number;
    username?: string;
    followers_count?: number | string;
    follows_count?: number | string;
    media_count?: number | string;
  }>(url, { method: "GET", headers: { Authorization: `Bearer ${accessToken}` } }, "META_PROFILE_READ_FAILED");
  if (profile.id === undefined || !profile.username?.trim()) throw new MetaInstagramError("META_PROFILE_INCOMPLETE");
  const metrics: Record<string, number> = {};
  for (const [key, value] of Object.entries({
    followers: profile.followers_count,
    following: profile.follows_count,
    media: profile.media_count,
  })) {
    if (value !== undefined && Number.isFinite(Number(value))) metrics[key] = Number(value);
  }
  return { externalAccountId: String(profile.id), accountName: profile.username, accountType: "BUSINESS", metrics };
}

export interface InstagramDiscoveredProfile {
  username: string;
  name: string | null;
  biography: string | null;
  website: string | null;
  profilePictureUrl: string | null;
  followers: number | null;
  following: number | null;
  mediaCount: number | null;
  recentMedia: Array<{
    permalink: string | null;
    caption: string | null;
    timestamp: string | null;
    mediaType: string | null;
    likes: number | null;
    comments: number | null;
  }>;
}

function numberOrNull(value: unknown): number | null {
  const n = Number(value);
  return value !== undefined && value !== null && Number.isFinite(n) ? n : null;
}

function stringOrNull(value: unknown, max = 2000): string | null {
  return typeof value === "string" && value.trim() ? value.trim().slice(0, max) : null;
}

/**
 * Business Discovery: reads public data of another Business/Creator Instagram account by exact
 * username, through the connected account (needs instagram_basic + instagram_manage_insights).
 */
export async function discoverInstagramProfile(
  accessToken: string,
  instagramAccountId: string,
  username: string,
  fetcher: typeof fetch = fetch,
): Promise<InstagramDiscoveredProfile> {
  if (!/^\d{1,40}$/.test(instagramAccountId)) throw new MetaInstagramError("META_PROFILE_INCOMPLETE");
  if (!/^[a-z0-9._]{1,30}$/.test(username)) throw new MetaInstagramError("INVALID_INSTAGRAM_USERNAME");
  const url = new URL(`https://graph.facebook.com/${GRAPH_API_VERSION}/${instagramAccountId}`);
  url.searchParams.set("fields", `business_discovery.username(${username}){username,name,biography,website,profile_picture_url,followers_count,follows_count,media_count,media.limit(6){permalink,caption,timestamp,media_type,like_count,comments_count}}`);
  let response: Response;
  try {
    response = await fetcher(url, { headers: { Authorization: `Bearer ${accessToken}` }, signal: AbortSignal.timeout(15_000) });
  } catch {
    throw new MetaInstagramError("META_API_UNAVAILABLE");
  }
  let body: any;
  try { body = await response.json(); } catch { throw new MetaInstagramError("META_PROFILE_READ_FAILED"); }
  if (!response.ok || body?.error) {
    const code = Number(body?.error?.code);
    // 110 / 100 with a subcode: username does not exist or is not a Business/Creator account.
    if (code === 110 || (code === 100 && response.status === 400)) throw new MetaInstagramError("INSTAGRAM_PROFILE_NOT_FOUND");
    throw new MetaInstagramError(metaErrorCode(response, body));
  }
  const found = body?.business_discovery;
  if (!found || typeof found !== "object" || !stringOrNull(found.username)) throw new MetaInstagramError("INSTAGRAM_PROFILE_NOT_FOUND");
  const media = Array.isArray(found.media?.data) ? found.media.data : [];
  return {
    username: stringOrNull(found.username, 30)!,
    name: stringOrNull(found.name, 200),
    biography: stringOrNull(found.biography),
    website: stringOrNull(found.website),
    profilePictureUrl: stringOrNull(found.profile_picture_url),
    followers: numberOrNull(found.followers_count),
    following: numberOrNull(found.follows_count),
    mediaCount: numberOrNull(found.media_count),
    recentMedia: media.slice(0, 6).map((item: any) => ({
      permalink: stringOrNull(item?.permalink),
      caption: stringOrNull(item?.caption, 300),
      timestamp: stringOrNull(item?.timestamp, 40),
      mediaType: stringOrNull(item?.media_type, 40),
      likes: numberOrNull(item?.like_count),
      comments: numberOrNull(item?.comments_count),
    })),
  };
}

/**
 * Best effort: name/username of whoever wrote to the connected account (Instagram-scoped id).
 * Meta only answers this with the token of the Page linked to the Instagram account, so the
 * user token is first exchanged for that Page token via /me/accounts.
 */
export async function readInstagramSender(
  userAccessToken: string,
  instagramAccountId: string,
  senderId: string,
  fetcher: typeof fetch = fetch,
): Promise<{ name: string | null; username: string | null } | null> {
  if (!/^\d{1,40}$/.test(senderId) || !/^\d{1,40}$/.test(instagramAccountId)) return null;
  try {
    const pagesUrl = new URL(`https://graph.facebook.com/${GRAPH_API_VERSION}/me/accounts`);
    pagesUrl.searchParams.set("fields", "access_token,instagram_business_account{id}");
    const pagesResponse = await fetcher(pagesUrl, { headers: { Authorization: `Bearer ${userAccessToken}` }, signal: AbortSignal.timeout(5_000) });
    if (!pagesResponse.ok) return null;
    const pages: any = await pagesResponse.json();
    const page = (Array.isArray(pages?.data) ? pages.data : [])
      .find((p: any) => String(p?.instagram_business_account?.id ?? "") === instagramAccountId);
    const pageToken = typeof page?.access_token === "string" ? page.access_token : "";
    if (!pageToken) return null;
    const url = new URL(`https://graph.facebook.com/${GRAPH_API_VERSION}/${senderId}`);
    url.searchParams.set("fields", "name,username");
    const response = await fetcher(url, { headers: { Authorization: `Bearer ${pageToken}` }, signal: AbortSignal.timeout(5_000) });
    if (!response.ok) return null;
    const body: any = await response.json();
    const name = stringOrNull(body?.name, 200);
    const username = stringOrNull(body?.username, 30);
    return name || username ? { name, username } : null;
  } catch {
    return null;
  }
}

function encryptionKey(): Buffer {
  const secret = process.env.SESSION_SECRET;
  if (!secret) throw new MetaInstagramError("TOKEN_ENCRYPTION_NOT_CONFIGURED");
  return Buffer.from(hkdfSync(
    "sha256",
    Buffer.from(secret, "utf8"),
    Buffer.from("nextform-ai-social-token-v1", "utf8"),
    Buffer.from("instagram-access-token", "utf8"),
    32,
  ));
}

export function encryptInstagramToken(token: string) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", encryptionKey(), iv);
  const ciphertext = Buffer.concat([cipher.update(token, "utf8"), cipher.final()]);
  return {
    accessTokenCiphertext: ciphertext.toString("base64"),
    accessTokenIv: iv.toString("base64"),
    accessTokenTag: cipher.getAuthTag().toString("base64"),
  };
}

export function decryptInstagramToken(input: {
  accessTokenCiphertext: string | null;
  accessTokenIv: string | null;
  accessTokenTag: string | null;
}): string {
  if (!input.accessTokenCiphertext || !input.accessTokenIv || !input.accessTokenTag) {
    throw new MetaInstagramError("META_TOKEN_UNAVAILABLE");
  }
  try {
    const decipher = createDecipheriv(
      "aes-256-gcm",
      encryptionKey(),
      Buffer.from(input.accessTokenIv, "base64"),
    );
    decipher.setAuthTag(Buffer.from(input.accessTokenTag, "base64"));
    return Buffer.concat([
      decipher.update(Buffer.from(input.accessTokenCiphertext, "base64")),
      decipher.final(),
    ]).toString("utf8");
  } catch {
    throw new MetaInstagramError("META_TOKEN_DECRYPT_FAILED");
  }
}

export function hashOAuthState(state: string): string {
  return createHash("sha256").update(state, "utf8").digest("hex");
}

export function safeMetaError(error: unknown): string {
  if (error instanceof MetaInstagramError) return error.code;
  return "META_API_UNAVAILABLE";
}
