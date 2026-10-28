import type { RequestHandler, Request } from "express";
import { getSessionUser, isSessionSecretReady } from "../lib/internalAuth";

type InternalAuthRequest = Request & { authUserId?: string; authUserEmail?: string };

export function userId(req: Request) {
  const id = (req as InternalAuthRequest).authUserId;
  if (!id) throw new Error("Authentication middleware required");
  return id;
}

export const privateAccess: RequestHandler = async (req, res, next) => {
  if (!isSessionSecretReady()) {
    res.status(503).json({ error: "AUTH_NOT_CONFIGURED" });
    return;
  }
  const user = await getSessionUser(req);
  if (!user) {
    res.status(401).json({ error: "UNAUTHORIZED" });
    return;
  }
  (req as InternalAuthRequest).authUserId = user.id;
  (req as InternalAuthRequest).authUserEmail = user.email;
  if (!["GET", "HEAD", "OPTIONS"].includes(req.method)) {
    const origin = req.get("origin");
    const fetchSite = req.get("sec-fetch-site");
    if (fetchSite === "cross-site") {
      res.status(403).json({ error: "FORBIDDEN_ORIGIN" });
      return;
    }
    if (origin) {
      try {
        const originHost = new URL(origin).host;
        const allowedHosts = new Set([
          req.get("host"),
          req.get("x-forwarded-host")?.split(",")[0]?.trim(),
        ].filter(Boolean));
        if (!allowedHosts.has(originHost)) {
          res.status(403).json({ error: "FORBIDDEN_ORIGIN" });
          return;
        }
      } catch {
        res.status(403).json({ error: "FORBIDDEN_ORIGIN" });
        return;
      }
    }
  }
  next();
};
