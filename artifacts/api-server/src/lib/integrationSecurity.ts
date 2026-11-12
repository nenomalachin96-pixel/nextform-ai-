import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  hkdfSync,
  randomBytes,
  timingSafeEqual,
} from "node:crypto";

function keyFor(purpose: string): Buffer {
  const sessionSecret = process.env.SESSION_SECRET?.trim();
  if (!sessionSecret) throw Object.assign(new Error("TOKEN_ENCRYPTION_NOT_CONFIGURED"), { code: "TOKEN_ENCRYPTION_NOT_CONFIGURED" });
  return Buffer.from(hkdfSync(
    "sha256",
    Buffer.from(sessionSecret, "utf8"),
    Buffer.from("nextform-ai-integrations-v1", "utf8"),
    Buffer.from(purpose, "utf8"),
    32,
  ));
}

export function encryptIntegrationValue(value: string, purpose: string) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", keyFor(purpose), iv);
  const ciphertext = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
  return {
    ciphertext: ciphertext.toString("base64"),
    iv: iv.toString("base64"),
    tag: cipher.getAuthTag().toString("base64"),
  };
}

export function decryptIntegrationValue(
  ciphertext: string | null,
  iv: string | null,
  tag: string | null,
  purpose: string,
): string {
  if (!ciphertext || !iv || !tag) {
    throw Object.assign(new Error("INTEGRATION_TOKEN_UNAVAILABLE"), { code: "INTEGRATION_TOKEN_UNAVAILABLE" });
  }
  try {
    const decipher = createDecipheriv("aes-256-gcm", keyFor(purpose), Buffer.from(iv, "base64"));
    decipher.setAuthTag(Buffer.from(tag, "base64"));
    return Buffer.concat([
      decipher.update(Buffer.from(ciphertext, "base64")),
      decipher.final(),
    ]).toString("utf8");
  } catch {
    throw Object.assign(new Error("INTEGRATION_TOKEN_DECRYPT_FAILED"), { code: "INTEGRATION_TOKEN_DECRYPT_FAILED" });
  }
}

export function hashIntegrationState(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

export function verifyMetaWebhookSignature(
  rawBody: Buffer,
  signature: string | null | undefined,
  appSecret: string | null | undefined,
): boolean {
  if (!Buffer.isBuffer(rawBody) || !appSecret) return false;
  const match = /^sha256=([a-f0-9]{64})$/i.exec(signature ?? "");
  if (!match) return false;
  const expected = createHmac("sha256", appSecret).update(rawBody).digest();
  const received = Buffer.from(match[1]!, "hex");
  return received.length === expected.length && timingSafeEqual(received, expected);
}

export function createWebsiteLeadSignature(
  rawBody: Buffer,
  timestamp: string,
  nonce: string,
  secret: string,
): string {
  return `sha256=${createHmac("sha256", secret)
    .update(`${timestamp}.${nonce}.`)
    .update(rawBody)
    .digest("hex")}`;
}

export function verifyWebsiteLeadSignature(
  rawBody: Buffer,
  timestamp: string,
  nonce: string,
  signature: string | null | undefined,
  secret: string,
): boolean {
  if (!Buffer.isBuffer(rawBody) || !secret) return false;
  const match = /^sha256=([a-f0-9]{64})$/i.exec(signature ?? "");
  if (!match) return false;
  const expected = Buffer.from(createWebsiteLeadSignature(rawBody, timestamp, nonce, secret).slice(7), "hex");
  const received = Buffer.from(match[1]!, "hex");
  return received.length === expected.length && timingSafeEqual(received, expected);
}
