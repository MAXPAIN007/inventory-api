import { describe, expect, it } from "vitest";
import { validatePassword, validateUsername } from "../src/auth/credentials.js";

describe("validateUsername", () => {
  it("lower-cases the input", () => {
    expect(validateUsername("Alice.Smith_1-x")).toEqual({ ok: true, value: "alice.smith_1-x" });
  });

  it("accepts the boundary lengths 3 and 32", () => {
    expect(validateUsername("abc").ok).toBe(true);
    expect(validateUsername("a".repeat(32)).ok).toBe(true);
  });

  it.each(["ab", "a".repeat(33), "has space", "ü-user", "a@b.c", "", "a/b"])(
    "rejects %j",
    (name) => {
      expect(validateUsername(name).ok).toBe(false);
    },
  );
});

describe("validatePassword", () => {
  it("accepts the boundary lengths 12 and 128", () => {
    expect(validatePassword("a".repeat(12), "bob").ok).toBe(true);
    expect(validatePassword("a".repeat(128), "bob").ok).toBe(true);
  });

  it("rejects 11 and 129 characters", () => {
    expect(validatePassword("a".repeat(11), "bob").ok).toBe(false);
    expect(validatePassword("a".repeat(129), "bob").ok).toBe(false);
  });

  it("counts characters, not UTF-16 units", () => {
    expect(validatePassword("😀".repeat(12), "bob").ok).toBe(true);
  });

  it("accepts a passphrase with no composition rules", () => {
    expect(validatePassword("alllowercaseletters", "bob").ok).toBe(true);
  });

  it("rejects a password equal to the username, also in another letter case", () => {
    expect(validatePassword("warehouse.admin", "warehouse.admin").ok).toBe(false);
    expect(validatePassword("Warehouse.Admin", "warehouse.admin").ok).toBe(false);
  });
});
