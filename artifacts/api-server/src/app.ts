import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import express, { type Express, type ErrorRequestHandler } from "express";
import cookieParser from "cookie-parser";
import pinoHttp from "pino-http";
import router from "./routes";
import { logger } from "./lib/logger";

const app: Express = express();

app.use(
  pinoHttp({
    logger,
    serializers: {
      req(req) {
        return {
          id: req.id,
          method: req.method,
          url: req.url?.split("?")[0],
        };
      },
      res(res) {
        return {
          statusCode: res.statusCode,
        };
      },
    },
  }),
);
app.disable("x-powered-by");
app.set("trust proxy", 1);
app.use((req, res, next) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Cache-Control", "no-store");
  const requestId = String(req.id ?? "");
  if (/^[A-Za-z0-9_-]{1,64}$/.test(requestId)) res.setHeader("X-Request-Id", requestId);
  next();
});
app.use(express.json({
  limit: "8mb",
  verify: (req, _res, buffer) => {
    (req as express.Request & { rawBody?: Buffer }).rawBody = Buffer.from(buffer);
  },
}));
app.use(express.urlencoded({ extended: true }));
app.use(cookieParser());
app.use("/api", router);

// Single-service hosting (e.g. Railway): serve the built frontend from this process.
// WEB_DIST_DIR overrides the default location next to this bundle; nothing is served when it is missing.
const webDistDir = process.env.WEB_DIST_DIR
  ? path.resolve(process.env.WEB_DIST_DIR)
  : path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../nextform-ai/dist/public");
const webIndex = path.join(webDistDir, "index.html");
if (existsSync(webIndex)) {
  app.use(
    "/assets",
    express.static(path.join(webDistDir, "assets"), {
      index: false,
      fallthrough: false,
      setHeaders: (res) => res.setHeader("Cache-Control", "public, max-age=31536000, immutable"),
    }),
  );
  app.use(express.static(webDistDir, { index: false }));
  app.get(/^(?!\/api(?:\/|$)).*/, (_req, res) => {
    res.sendFile(webIndex);
  });
  logger.info({ webDistDir }, "serving built frontend");
}

const errorHandler: ErrorRequestHandler = (err, req, res, _next) => {
  const rawRequestId = String(req.id ?? "");
  const requestId = /^[A-Za-z0-9_-]{1,64}$/.test(rawRequestId) ? rawRequestId : undefined;
  const withRequestId = (error: string, extra: Record<string, string> = {}) => ({
    error,
    ...extra,
    ...(requestId ? { requestId } : {}),
  });
  if (err?.name === "ZodError" || err?.type === "entity.parse.failed") {
    // Only paths and issue codes: never values, which may carry personal data.
    const issues = Array.isArray(err?.issues)
      ? err.issues.slice(0, 5).map((issue: { path?: unknown[]; code?: string }) => `${(issue.path ?? []).join(".")}:${issue.code}`)
      : [];
    req.log?.warn({ code: "INVALID_INPUT", path: req.path, issues }, "Validation failed");
    res.status(400).json(withRequestId("INVALID_INPUT"));
    return;
  }
  if (err?.type === "entity.too.large") {
    res.status(413).json(withRequestId("FILE_TOO_LARGE"));
    return;
  }
  if (typeof err?.status === "number" && err?.code) {
    res.status(err.status).json(withRequestId(err.code, {
      ...(typeof err.existingRecordId === "string" ? { existingRecordId: err.existingRecordId } : {}),
    }));
    return;
  }
  req.log.error({ name: err?.name }, "Request failed");
  res.status(500).json(withRequestId("SERVER_ERROR"));
};
app.use(errorHandler);

export default app;
