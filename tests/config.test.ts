import { describe, expect, it } from "vitest";
import { loadConfig } from "../src/config.js";

describe("loadConfig", () => {
  it("uses defaults when no variables are set", () => {
    expect(loadConfig({})).toEqual({
      port: 3000,
      databaseFile: "./data/inventory.db",
    });
  });

  it("reads PORT and DATABASE_FILE from the environment", () => {
    expect(loadConfig({ PORT: "8080", DATABASE_FILE: "/tmp/x.db" })).toEqual({
      port: 8080,
      databaseFile: "/tmp/x.db",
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
});
