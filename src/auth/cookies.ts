import { serialize } from "cookie";
import type { Config } from "../config.js";
import { SESSION_COOKIE } from "./middleware.js";
import { SESSION_TTL_MS } from "./sessions.js";

function attributes(config: Config) {
  return {
    httpOnly: true,
    sameSite: "strict",
    path: "/",
    secure: config.cookieSecure,
  } as const;
}

/** The `Set-Cookie` value that starts or replaces the Session cookie. */
export function sessionCookie(config: Config, token: string): string {
  return serialize(SESSION_COOKIE, token, { ...attributes(config), maxAge: SESSION_TTL_MS / 1000 });
}

/** The `Set-Cookie` value that removes the Session cookie. Same attributes, so the browser matches it. */
export function clearedSessionCookie(config: Config): string {
  return serialize(SESSION_COOKIE, "", { ...attributes(config), maxAge: 0 });
}
