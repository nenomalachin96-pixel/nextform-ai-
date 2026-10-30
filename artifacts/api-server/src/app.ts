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
app.use((_req, res, next) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Cache-Control", "no-store");
  next();
});
app.use(express.json({ limit: "8mb" }));
app.use(express.urlencoded({ extended: true }));
app.use(cookieParser());
app.use("/api", router);

const errorHandler: ErrorRequestHandler = (err, req, res, _next) => {
  if (err?.name === "ZodError" || err?.type === "entity.parse.failed") {
    res.status(400).json({ error: "INVALID_INPUT" });
    return;
  }
  if (err?.type === "entity.too.large") {
    res.status(413).json({ error: "FILE_TOO_LARGE" });
    return;
  }
  if (typeof err?.status === "number" && err?.code) {
    res.status(err.status).json({
      error: err.code,
      ...(typeof err.existingRecordId === "string" ? { existingRecordId: err.existingRecordId } : {}),
    });
    return;
  }
  req.log.error({ name: err?.name }, "Request failed");
  res.status(500).json({ error: "SERVER_ERROR" });
};
app.use(errorHandler);

export default app;
