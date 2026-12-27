export interface Config {
  port: number;
  databaseFile: string;
  /** Adds the `Secure` attribute to the Session cookie. */
  cookieSecure: boolean;
  /** Number of trusted reverse proxies in front of the server. 0 means none. */
  trustProxy: number;
}

const DEFAULT_PORT = 3000;
const DEFAULT_DATABASE_FILE = "./data/inventory.db";

/**
 * Reads and validates configuration from an environment-like object.
 * Throws an Error listing every invalid variable. It never echoes values.
 */
export function loadConfig(env: Record<string, string | undefined>): Config {
  const problems: string[] = [];

  let port = DEFAULT_PORT;
  if (env.PORT !== undefined) {
    const parsed = /^\d+$/.test(env.PORT) ? Number(env.PORT) : NaN;
    if (Number.isInteger(parsed) && parsed >= 1 && parsed <= 65535) {
      port = parsed;
    } else {
      problems.push("PORT must be an integer between 1 and 65535");
    }
  }

  let databaseFile = DEFAULT_DATABASE_FILE;
  if (env.DATABASE_FILE !== undefined) {
    if (env.DATABASE_FILE.trim() === "") {
      problems.push("DATABASE_FILE must not be empty");
    } else {
      databaseFile = env.DATABASE_FILE;
    }
  }

  const production = env.NODE_ENV === "production";
  let cookieSecure = production;
  if (env.COOKIE_SECURE !== undefined) {
    if (env.COOKIE_SECURE === "true" || env.COOKIE_SECURE === "false") {
      cookieSecure = env.COOKIE_SECURE === "true";
      if (production && !cookieSecure) {
        problems.push("COOKIE_SECURE must not be false in production");
      }
    } else {
      problems.push("COOKIE_SECURE must be true or false");
    }
  }

  let trustProxy = 0;
  if (env.TRUST_PROXY !== undefined) {
    const parsed = /^\d+$/.test(env.TRUST_PROXY) ? Number(env.TRUST_PROXY) : NaN;
    if (Number.isSafeInteger(parsed)) {
      trustProxy = parsed;
    } else {
      problems.push("TRUST_PROXY must be a whole number of trusted proxies");
    }
  }

  if (problems.length > 0) {
    throw new Error(`Invalid configuration: ${problems.join("; ")}`);
  }
  return { port, databaseFile, cookieSecure, trustProxy };
}
