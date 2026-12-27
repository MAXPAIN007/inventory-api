import { describe, expect, it } from "vitest";
import { loadConfig, startupWarnings } from "../src/config.js";

describe("loadConfig", () => {
  it("uses defaults when no variables are set", () => {
    expect(loadConfig({})).toEqual({
      port: 3000,
      databaseFile: "./data/inventory.db",
      cookieSecure: false,
      trustProxy: 0,
    });
  });

  it("reads PORT and DATABASE_FILE from the environment", () => {
    expect(loadConfig({ PORT: "8080", DATABASE_FILE: "/tmp/x.db" })).toEqual({
      port: 8080,
      databaseFile: "/tmp/x.db",
      cookieSecure: false,
      trustProxy: 0,
    });
  });

  it.each(["abc", "0", "65536", "-1", "3000.5", "", " ", "80abc"])(
    "rejects invalid PORT %j and names the variable",
    (port) => {
      expect(() => loadConfig({ PORT: port })).toThrow(/PORT/);
    },
  );

  it("accepts the boundary ports 1 and 65535", () => {
    expect(loadConfig({ PORT: "1" }).port).toBe(1);
    expect(loadConfig({ PORT: "65535" }).port).toBe(65535);
  });

  it.each(["", "   "])("rejects empty DATABASE_FILE %j", (file) => {
    expect(() => loadConfig({ DATABASE_FILE: file })).toThrow(/DATABASE_FILE/);
  });

  describe("COOKIE_SECURE", () => {
    it("defaults to false outside production", () => {
      expect(loadConfig({}).cookieSecure).toBe(false);
      expect(loadConfig({ NODE_ENV: "development" }).cookieSecure).toBe(false);
    });

    it("can be turned on outside production", () => {
      expect(loadConfig({ COOKIE_SECURE: "true" }).cookieSecure).toBe(true);
    });

    it("defaults to true in production", () => {
      expect(loadConfig({ NODE_ENV: "production" }).cookieSecure).toBe(true);
      expect(loadConfig({ NODE_ENV: "production", COOKIE_SECURE: "true" }).cookieSecure).toBe(true);
    });

    it("stops the server from starting when false in production", () => {
      expect(() => loadConfig({ NODE_ENV: "production", COOKIE_SECURE: "false" })).toThrow(
        /COOKIE_SECURE/,
      );
    });

    it.each(["yes", "1", "TRUE", ""])("rejects invalid value %j", (value) => {
      expect(() => loadConfig({ COOKIE_SECURE: value })).toThrow(/COOKIE_SECURE/);
    });
  });

  describe("TRUST_PROXY", () => {
    it("is off by default", () => {
      expect(loadConfig({}).trustProxy).toBe(0);
    });

    it("reads a whole number of proxies", () => {
      expect(loadConfig({ TRUST_PROXY: "1" }).trustProxy).toBe(1);
      expect(loadConfig({ TRUST_PROXY: "2" }).trustProxy).toBe(2);
      expect(loadConfig({ TRUST_PROXY: "0" }).trustProxy).toBe(0);
    });

    it.each(["true", "-1", "1.5", "", " ", "1 ", "0x1", "99999999999999999999"])(
      "rejects invalid value %j",
      (value) => {
        expect(() => loadConfig({ TRUST_PROXY: value })).toThrow(/TRUST_PROXY/);
      },
    );
  });

  it("reports all problems together and never echoes values", () => {
    let message = "";
    try {
      loadConfig({ PORT: "secret-port", COOKIE_SECURE: "secret-flag", TRUST_PROXY: "secret-hops" });
    } catch (err) {
      message = (err as Error).message;
    }
    expect(message).toMatch(/PORT/);
    expect(message).toMatch(/COOKIE_SECURE/);
    expect(message).toMatch(/TRUST_PROXY/);
    expect(message).not.toContain("secret");
  });
});

describe("startupWarnings", () => {
  const secureProxyless = { port: 3000, databaseFile: "x.db", cookieSecure: true, trustProxy: 0 };

  it("is silent when cookies are Secure, no proxy is declared and it is not production", () => {
    expect(startupWarnings(secureProxyless, {})).toEqual([]);
  });

  it("warns that cookies are sent without Secure, and says local development is fine", () => {
    const warnings = startupWarnings({ ...secureProxyless, cookieSecure: false }, {});
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toMatch(/Secure/);
    expect(warnings[0]).toMatch(/local development/);
    expect(warnings[0]).toMatch(/NODE_ENV=production/);
  });

  it("warns when TRUST_PROXY is set, with the number, and about forged addresses", () => {
    const warnings = startupWarnings({ ...secureProxyless, trustProxy: 2 }, {});
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toMatch(/TRUST_PROXY=2/);
    expect(warnings[0]).toMatch(/forge/);
  });

  it("warns in production when no proxy is declared", () => {
    const warnings = startupWarnings(secureProxyless, { NODE_ENV: "production" });
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toMatch(/TRUST_PROXY is not set/);
    expect(warnings[0]).toMatch(/share the proxy address/);
  });

  it("gives every warning that applies, and none twice", () => {
    const warnings = startupWarnings(
      { ...secureProxyless, cookieSecure: false, trustProxy: 1 },
      { NODE_ENV: "development" },
    );
    expect(warnings).toHaveLength(2);
  });

  it("never prints a value from the environment, even when every warning applies", () => {
    const env = { NODE_ENV: "production", COOKIE_SECRET: "super-secret-value" };
    const all = startupWarnings({ ...secureProxyless, cookieSecure: false, trustProxy: 3 }, env);
    expect(all).toHaveLength(2); // not Secure, and TRUST_PROXY set (the "not set" warning is excluded)
    expect(all.join(" ")).not.toContain("super-secret-value");
    expect(all.join(" ")).toMatch(/TRUST_PROXY=3/);
  });

  it("never prints a value from the environment", () => {
    const env = {
      NODE_ENV: "production",
      COOKIE_SECRET: "super-secret-value",
      DATABASE_FILE: "C:\\secret\\path.db",
    };
    const text = startupWarnings({ ...secureProxyless, databaseFile: env.DATABASE_FILE }, env).join("\n");
    expect(text).not.toContain("super-secret-value");
    expect(text).not.toContain("secret");
    expect(text).not.toContain("C:");
  });
});
