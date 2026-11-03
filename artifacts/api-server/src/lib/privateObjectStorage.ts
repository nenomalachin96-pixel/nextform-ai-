import { randomUUID } from "node:crypto";
import { createReadStream } from "node:fs";
import { mkdir, readFile, stat, unlink } from "node:fs/promises";
import pathModule from "node:path";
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

function testStorageDirectory() {
  if (process.env.NODE_ENV !== "test") return undefined;
  const directory = process.env.NEXTFORM_TEST_STORAGE_DIR;
  return directory ? pathModule.resolve(directory) : undefined;
}

function documentIdFromPath(objectPath: string) {
  const expectedPrefix = `${privateDirectory()}/`;
  const relativePath = objectPath.startsWith(expectedPrefix)
    ? objectPath.slice(expectedPrefix.length)
    : "";
  const parts = relativePath.split("/");
  const normalPath = parts.length === 2 && parts[0] === "documents";
  const testPath = parts.length === 4 && parts[0] === "testdata" &&
    /^[0-9a-f-]{36}$/i.test(parts[1] ?? "") && parts[2] === "documents";
  const id = normalPath ? parts[1] : testPath ? parts[3] : "";
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw new Error("INVALID_OBJECT_PATH");
  return id;
}

export class PrivateObjectStorage {
  makeObjectPath(id = randomUUID(), testSessionId?: string) {
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw new Error("INVALID_OBJECT_PATH");
    if (testSessionId) {
      if (!/^[0-9a-f-]{36}$/i.test(testSessionId)) throw new Error("INVALID_OBJECT_PATH");
      return `${privateDirectory()}/testdata/${testSessionId}/documents/${id}`;
    }
    return `${privateDirectory()}/documents/${id}`;
  }

  isTestObjectPath(path: string, testSessionId: string) {
    if (!/^[0-9a-f-]{36}$/i.test(testSessionId)) return false;
    const prefix = `${privateDirectory()}/testdata/${testSessionId}/documents/`;
    if (!path.startsWith(prefix)) return false;
    return /^[0-9a-f-]{36}$/i.test(path.slice(prefix.length));
  }

  fileForPath(path: string): File {
    const id = documentIdFromPath(path);
    const testDirectory = testStorageDirectory();
    if (testDirectory) {
      const localPath = pathModule.join(testDirectory, `${id}.bin`);
      const localFile = {
        getMetadata: async () => [{ size: (await stat(localPath)).size }],
        download: async () => [await readFile(localPath)],
        exists: async () => {
          try {
            await stat(localPath);
            return [true];
          } catch {
            return [false];
          }
        },
        createReadStream: () => createReadStream(localPath),
        delete: async () => {
          try {
            await unlink(localPath);
          } catch (error) {
            if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
          }
        },
      };
      return localFile as unknown as File;
    }
    const { bucketName, objectName } = parseObjectPath(path);
    return objectStorageClient.bucket(bucketName).file(objectName);
  }

  async createUploadUrl(path: string) {
    const id = documentIdFromPath(path);
    if (testStorageDirectory()) {
      const origin = process.env.NEXTFORM_TEST_WEB_ORIGIN;
      if (!origin) throw new Error("TEST_STORAGE_ORIGIN_NOT_CONFIGURED");
      return `${origin.replace(/\/+$/, "")}/api/__e2e/storage/${id}`;
    }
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
