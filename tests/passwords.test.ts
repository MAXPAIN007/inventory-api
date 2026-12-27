import { describe, expect, it } from "vitest";
import { dummyHashFor, hashPassword, verifyPassword } from "../src/auth/passwords.js";

describe("password hashing with production parameters", () => {
  it("hashes and checks for real, and the stored string carries the parameters", async () => {
    const stored = await hashPassword("correct horse battery");

    const parts = stored.split("$");
    expect(parts).toHaveLength(6);
    expect(parts.slice(0, 4)).toEqual(["scrypt", "131072", "8", "1"]);
    // 16-byte salt and 64-byte key, base64url without padding.
    expect(Buffer.from(parts[4] ?? "", "base64url")).toHaveLength(16);
    expect(Buffer.from(parts[5] ?? "", "base64url")).toHaveLength(64);
    expect(stored).not.toContain("correct horse battery");

    expect(await verifyPassword("correct horse battery", stored)).toBe(true);
    expect(await verifyPassword("correct horse batterz", stored)).toBe(false);
  }, 30_000);
});

describe("dummy hash", () => {
  it("is a valid production-parameter hash that no password matches", async () => {
    const dummy = dummyHashFor();
    expect(dummy.split("$").slice(0, 4)).toEqual(["scrypt", "131072", "8", "1"]);
    expect(await verifyPassword("some password to try", dummy)).toBe(false);
  }, 30_000);

  it("follows the override parameters", () => {
    expect(dummyHashFor({ N: 16, r: 1, p: 1 }).startsWith("scrypt$16$1$1$")).toBe(true);
  });
});

describe("password hashing with cheap parameters", () => {
  const cheap = { N: 16, r: 1, p: 1 };

  it("uses a new salt for every hash", async () => {
    const a = await hashPassword("same password here", cheap);
    const b = await hashPassword("same password here", cheap);
    expect(a).not.toBe(b);
    expect(a.startsWith("scrypt$16$1$1$")).toBe(true);
  });

  it("checks against the parameters stored in the hash", async () => {
    const stored = await hashPassword("some long password", cheap);
    expect(await verifyPassword("some long password", stored)).toBe(true);
  });

  it.each(["", "not-a-real-hash", "scrypt$16$1$1$abc", "bcrypt$16$1$1$aaaa$bbbb", "scrypt$x$1$1$aaaa$bbbb"])(
    "returns false for a malformed stored value %j",
    async (stored) => {
      expect(await verifyPassword("whatever", stored)).toBe(false);
    },
  );
});
