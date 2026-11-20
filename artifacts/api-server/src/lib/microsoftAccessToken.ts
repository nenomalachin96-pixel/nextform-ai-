import { and, eq, sql } from "drizzle-orm";
import { db, integrationConnections } from "@workspace/db";
import { decryptProviderToken, encryptProviderToken, refreshIntegrationAccessToken } from "./integrationProviders";

function fail(code: string): never { throw Object.assign(new Error(code), { code, status: 409 }); }

// Reread under a row lock: rotation is shared across mail/calendar and API processes.
export async function microsoftAccessToken(userId: string, requiredScope?: string, rejectedToken?: string, expectedAccountId?: string | null) {
  return db.transaction(async (tx) => {
    await tx.execute(sql`SET LOCAL lock_timeout = '15s'`);
    const [connection] = await tx.select().from(integrationConnections).where(and(
      eq(integrationConnections.userId, userId), eq(integrationConnections.provider, "microsoft_graph"),
    )).for("update").limit(1);
    if (!connection?.accessTokenCiphertext || connection.status !== "connected") fail("INTEGRATION_NOT_CONNECTED");
    if (expectedAccountId !== undefined && connection.externalAccountId !== expectedAccountId) fail("INTEGRATION_NOT_CONNECTED");
    if (requiredScope && !(connection.scopes ?? []).includes(requiredScope)) {
      fail(requiredScope === "Calendars.ReadWrite" ? "OUTLOOK_CALENDAR_PERMISSION_REQUIRED" : "OUTLOOK_PERMISSION_REQUIRED");
    }
    const decrypt = (refresh: boolean) => decryptProviderToken(
      refresh ? connection.refreshTokenCiphertext : connection.accessTokenCiphertext,
      refresh ? connection.refreshTokenIv : connection.accessTokenIv,
      refresh ? connection.refreshTokenTag : connection.accessTokenTag, "microsoft_graph",
    );
    const currentToken = decrypt(false);
    if (rejectedToken && rejectedToken !== currentToken) return currentToken;
    if (!rejectedToken && (!connection.tokenExpiresAt || connection.tokenExpiresAt.getTime() > Date.now() + 30_000)) return currentToken;
    if (!connection.refreshTokenCiphertext) fail("INTEGRATION_TOKEN_EXPIRED");
    const refreshed = await refreshIntegrationAccessToken("microsoft_graph", decrypt(true));
    const access = encryptProviderToken(refreshed.accessToken, "microsoft_graph");
    const refresh = refreshed.refreshToken ? encryptProviderToken(refreshed.refreshToken, "microsoft_graph") : null;
    await tx.update(integrationConnections).set({
      accessTokenCiphertext: access.ciphertext, accessTokenIv: access.iv, accessTokenTag: access.tag,
      ...(refresh ? { refreshTokenCiphertext: refresh.ciphertext, refreshTokenIv: refresh.iv, refreshTokenTag: refresh.tag } : {}),
      tokenExpiresAt: refreshed.expiresAt, updatedAt: new Date(),
    }).where(and(eq(integrationConnections.userId, userId), eq(integrationConnections.provider, "microsoft_graph")));
    return refreshed.accessToken;
  });
}
