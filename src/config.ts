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

/**
 * Warnings to print once at start, for settings that are legal but easy to get
 * wrong. They only describe the setting. They never contain a value from the
 * environment, so nothing private reaches the log. Local development over HTTP
 * keeps working: a warning is not an error.
 */
export function startupWarnings(
  config: Config,
  env: Record<string, string | undefined>,
): string[] {
  const warnings: string[] = [];
  if (!config.cookieSecure) {
    warnings.push(
      "Session cookies are sent without the Secure attribute. This is fine for local development " +
        "over HTTP. In production serve the API over HTTPS and set NODE_ENV=production.",
    );
  }
  if (config.trustProxy > 0) {
    warnings.push(
      `TRUST_PROXY=${config.trustProxy}: the client address is read from X-Forwarded-For, counting ` +
        `${config.trustProxy} proxy hop(s) from the end. Let only your reverse proxy reach this port. ` +
        "Otherwise a client can forge its address and avoid the sign-in limits.",
    );
  } else if (env.NODE_ENV === "production") {
    warnings.push(
      "TRUST_PROXY is not set. If a reverse proxy sits in front of this server, every client " +
        "appears to share the proxy address, and failed sign-ins of a few people can block everyone. " +
        "Set TRUST_PROXY to the number of proxies.",
    );
  }
  return warnings;
}
