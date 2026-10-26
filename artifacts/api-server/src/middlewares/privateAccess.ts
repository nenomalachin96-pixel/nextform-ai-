import { getAuth } from "@clerk/express";
import type { RequestHandler, Request } from "express";

export function userId(req: Request) {
  const id = getAuth(req).userId;
  if (!id) throw new Error("Authentication middleware required");
  return id;
}

export const privateAccess: RequestHandler = (req, res, next) => {
  if (!getAuth(req).userId) {
    res.status(401).json({ error: "UNAUTHORIZED" });
    return;
  }
  if (!["GET", "HEAD", "OPTIONS"].includes(req.method)) {
    const origin = req.get("origin");
    const fetchSite = req.get("sec-fetch-site");
    if (fetchSite === "cross-site" ||
        (origin && new URL(origin).host !== req.get("host") &&
         new URL(origin).host !== req.get("x-forwarded-host"))) {
      res.status(403).json({ error: "FORBIDDEN_ORIGIN" });
      return;
    }
  }
  next();
};
