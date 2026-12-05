import { randomUUID } from "node:crypto";
import { createReadStream } from "node:fs";
import { readFile, stat, unlink } from "node:fs/promises";
import pathModule from "node:path";
import { PassThrough, Readable } from "node:stream";
import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";

/**
 * Private document storage on S3 or any S3-compatible service
 * (Cloudflare R2, Backblaze B2, MinIO, …).
 *
 * Configuration (environment):
 *   PRIVATE_OBJECT_DIR    "<bucket>" or "<bucket>/<prefix>" (required)
 *   S3_REGION             region; defaults to "auto" (R2) when S3_ENDPOINT is set, else "us-east-1"
 *   S3_ENDPOINT           custom endpoint for S3-compatible services (omit for AWS)
 *   S3_ACCESS_KEY_ID      access key; when omitted the AWS default credential chain is used
 *   S3_SECRET_ACCESS_KEY  secret key
 *   S3_FORCE_PATH_STYLE   "1" for path-style URLs (MinIO and some self-hosted services)
 */

const UPLOAD_URL_TTL_SECONDS = 15 * 60;

let cachedClient: S3Client | null = null;

function s3Client() {
  if (cachedClient) return cachedClient;
  const endpoint = process.env.S3_ENDPOINT?.trim() || undefined;
  const accessKeyId = process.env.S3_ACCESS_KEY_ID?.trim();
  const secretAccessKey = process.env.S3_SECRET_ACCESS_KEY?.trim();
  if (Boolean(accessKeyId) !== Boolean(secretAccessKey)) {
    throw new Error("OBJECT_STORAGE_NOT_CONFIGURED");
  }
  cachedClient = new S3Client({
    region: process.env.S3_REGION?.trim() || (endpoint ? "auto" : "us-east-1"),
    endpoint,
    forcePathStyle: process.env.S3_FORCE_PATH_STYLE === "1",
    credentials: accessKeyId && secretAccessKey ? { accessKeyId, secretAccessKey } : undefined,
  });
  return cachedClient;
}

function privateDirectory() {
  const directory = process.env.PRIVATE_OBJECT_DIR?.replace(/^\/+/, "").replace(/\/+$/, "");
  if (!directory) throw new Error("OBJECT_STORAGE_NOT_CONFIGURED");
  return directory;
}

function parseObjectPath(path: string) {
  const parts = path.replace(/^\/+/, "").split("/");
  if (parts.length < 2 || !parts[0] || !parts.slice(1).join("/")) {
    throw new Error("INVALID_OBJECT_PATH");
  }
  return { bucket: parts[0], key: parts.slice(1).join("/") };
}

function testStorageDirectory() {
  if (process.env.NODE_ENV !== "test") return undefined;
  const directory = process.env.NEXTFORM_TEST_STORAGE_DIR;
  return directory ? pathModule.resolve(directory) : undefined;
}

function documentIdFromPath(objectPath: string) {
  const expectedPrefix = `${privateDirectory()}/`;
  const relativePath = objectPath.replace(/^\/+/, "").startsWith(expectedPrefix)
    ? objectPath.replace(/^\/+/, "").slice(expectedPrefix.length)
    : "";
  const parts = relativePath.split("/");
  const normalPath = parts.length === 2 && parts[0] === "documents";
  const testPath = parts.length === 4 && parts[0] === "testdata" &&
    /^[0-9a-f-]{36}$/i.test(parts[1] ?? "") && parts[2] === "documents";
  const id = normalPath ? parts[1] : testPath ? parts[3] : "";
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw new Error("INVALID_OBJECT_PATH");
  return id;
}

/** Errors for a missing object carry `code: 404`, which the documents route relies on. */
function notFound() {
  return Object.assign(new Error("OBJECT_NOT_FOUND"), { code: 404 });
}

function isNotFound(error: unknown) {
  if (!error || typeof error !== "object") return false;
  const { name, $metadata } = error as { name?: string; $metadata?: { httpStatusCode?: number } };
  return name === "NotFound" || name === "NoSuchKey" || $metadata?.httpStatusCode === 404;
}

/** The subset of object operations the documents routes use. */
export interface StoredObject {
  getMetadata(): Promise<[{ size: number }]>;
  download(): Promise<[Buffer]>;
  exists(): Promise<[boolean]>;
  createReadStream(): Readable;
  delete(): Promise<void>;
}

function localObject(localPath: string): StoredObject {
  return {
    getMetadata: async () => {
      try {
        return [{ size: (await stat(localPath)).size }];
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") throw notFound();
        throw error;
      }
    },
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
}

function s3Object(bucket: string, key: string): StoredObject {
  return {
    getMetadata: async () => {
      try {
        const head = await s3Client().send(new HeadObjectCommand({ Bucket: bucket, Key: key }));
        return [{ size: Number(head.ContentLength) }];
      } catch (error) {
        if (isNotFound(error)) throw notFound();
        throw error;
      }
    },
    download: async () => {
      try {
        const object = await s3Client().send(new GetObjectCommand({ Bucket: bucket, Key: key }));
        if (!object.Body) throw notFound();
        return [Buffer.from(await object.Body.transformToByteArray())];
      } catch (error) {
        if (isNotFound(error)) throw notFound();
        throw error;
      }
    },
    exists: async () => {
      try {
        await s3Client().send(new HeadObjectCommand({ Bucket: bucket, Key: key }));
        return [true];
      } catch (error) {
        if (isNotFound(error)) return [false];
        throw error;
      }
    },
    createReadStream: () => {
      const output = new PassThrough();
      s3Client().send(new GetObjectCommand({ Bucket: bucket, Key: key }))
        .then((object) => {
          if (!(object.Body instanceof Readable)) throw notFound();
          object.Body.on("error", (error) => output.destroy(error));
          object.Body.pipe(output);
        })
        .catch((error) => output.destroy(isNotFound(error) ? notFound() : error as Error));
      return output;
    },
    delete: async () => {
      // DeleteObject succeeds for keys that do not exist.
      await s3Client().send(new DeleteObjectCommand({ Bucket: bucket, Key: key }));
    },
  };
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

  fileForPath(path: string): StoredObject {
    const id = documentIdFromPath(path);
    const testDirectory = testStorageDirectory();
    if (testDirectory) return localObject(pathModule.join(testDirectory, `${id}.bin`));
    const { bucket, key } = parseObjectPath(path);
    return s3Object(bucket, key);
  }

  /**
   * Presigned PUT URL valid for 15 minutes. When contentType is given it is part of the
   * signature, so the browser must send exactly that Content-Type header.
   */
  async createUploadUrl(path: string, contentType?: string) {
    const id = documentIdFromPath(path);
    const testDirectory = testStorageDirectory();
    if (testDirectory) {
      const origin = process.env.NEXTFORM_TEST_WEB_ORIGIN;
      if (!origin) throw new Error("TEST_STORAGE_ORIGIN_NOT_CONFIGURED");
      return `${origin.replace(/\/+$/, "")}/api/__e2e/storage/${id}`;
    }
    const { bucket, key } = parseObjectPath(path);
    let url: string;
    try {
      url = await getSignedUrl(
        s3Client(),
        new PutObjectCommand({ Bucket: bucket, Key: key, ContentType: contentType }),
        {
          expiresIn: UPLOAD_URL_TTL_SECONDS,
          ...(contentType ? { signableHeaders: new Set(["content-type"]) } : {}),
        },
      );
    } catch {
      throw new Error("OBJECT_STORAGE_SIGNING_FAILED");
    }
    const localHttp = process.env.NODE_ENV !== "production" && /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?\//.test(url);
    if (!url.startsWith("https://") && !localHttp) throw new Error("OBJECT_STORAGE_SIGNING_FAILED");
    return url;
  }

  async delete(path: string) {
    await this.fileForPath(path).delete();
  }
}
