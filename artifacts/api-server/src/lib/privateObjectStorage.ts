import { randomUUID } from "node:crypto";
import { Storage, type File } from "@google-cloud/storage";

const SIDECAR_ENDPOINT = "http://127.0.0.1:1106";

const objectStorageClient = new Storage({
  credentials: {
    audience: "replit",
    subject_token_type: "access_token",
    token_url: `${SIDECAR_ENDPOINT}/token`,
    type: "external_account",
    credential_source: {
      url: `${SIDECAR_ENDPOINT}/credential`,
      format: { type: "json", subject_token_field_name: "access_token" },
    },
    universe_domain: "googleapis.com",
  },
  projectId: "",
});

function privateDirectory() {
  const directory = process.env.PRIVATE_OBJECT_DIR?.replace(/\/+$/, "");
  if (!directory) throw new Error("OBJECT_STORAGE_NOT_CONFIGURED");
  return directory;
}

function parseObjectPath(path: string) {
  const parts = path.replace(/^\/+/, "").split("/");
  if (parts.length < 3 || !parts[0] || !parts.slice(1).join("/")) {
    throw new Error("INVALID_OBJECT_PATH");
  }
  return { bucketName: parts[0], objectName: parts.slice(1).join("/") };
}

export class PrivateObjectStorage {
  makeObjectPath(id = randomUUID()) {
    return `${privateDirectory()}/documents/${id}`;
  }

  fileForPath(path: string): File {
    const expectedPrefix = `${privateDirectory()}/documents/`;
    if (!path.startsWith(expectedPrefix) || !/^[0-9a-f-]{36}$/i.test(path.slice(expectedPrefix.length))) {
      throw new Error("INVALID_OBJECT_PATH");
    }
    const { bucketName, objectName } = parseObjectPath(path);
    return objectStorageClient.bucket(bucketName).file(objectName);
  }

  async createUploadUrl(path: string) {
    const file = this.fileForPath(path);
    const response = await fetch(`${SIDECAR_ENDPOINT}/object-storage/signed-object-url`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        bucket_name: file.bucket.name,
        object_name: file.name,
        method: "PUT",
        expires_at: new Date(Date.now() + 15 * 60 * 1000).toISOString(),
      }),
      signal: AbortSignal.timeout(30_000),
    });
    if (!response.ok) throw new Error("OBJECT_STORAGE_SIGNING_FAILED");
    const result = await response.json() as { signed_url?: unknown };
    if (typeof result.signed_url !== "string" || !result.signed_url.startsWith("https://")) {
      throw new Error("OBJECT_STORAGE_SIGNING_FAILED");
    }
    return result.signed_url;
  }

  async delete(path: string) {
    await this.fileForPath(path).delete({ ignoreNotFound: true });
  }
}
