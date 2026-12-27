import { parse } from "cookie";
import type { RequestHandler } from "express";
import type { Db } from "../db/client.js";
import { findSession, type AuthContext, type Role } from "./sessions.js";

export const SESSION_COOKIE = "sid";

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      /** Set by `authenticate` on every route behind it. */
      auth?: AuthContext;
    }
  }
}

/** Rejects requests without a valid Session with 401 `unauthorized`. */
export function authenticate(db: Db, clock: () => number): RequestHandler {
  return (req, res, next) => {
    const token = parse(req.headers.cookie ?? "")[SESSION_COOKIE];
    const auth = token ? findSession(db, token, clock()) : undefined;
    if (!auth) {
      res.status(401).json({ error: "unauthorized" });
      return;
    }
    req.auth = auth;
    next();
  };
}

/**
 * Allows only the listed Roles. Mount it behind `authenticate`: another Role
 * gets 403 `forbidden`, and a request without a Session gets 401.
 */
export function requireRole(...allowed: Role[]): RequestHandler {
  return (req, res, next) => {
    if (!req.auth) {
      res.status(401).json({ error: "unauthorized" });
      return;
    }
    if (!allowed.includes(req.auth.user.role)) {
      res.status(403).json({ error: "forbidden" });
      return;
    }
    next();
  };
}
