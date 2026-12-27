import { scrypt } from "node:crypto";
import request from "supertest";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../src/app.js";
import { dummyHashFor, PRODUCTION_SCRYPT, verifyPassword } from "../src/auth/passwords.js";
import { createClock, insertAccountWithPassword, testConfig } from "./helpers/auth.js";
import { createTestDb } from "./helpers/db.js";

// Passes every call through, so tests can see which scrypt work really ran.
vi.mock("node:crypto", async (importOriginal) => {
  const original = await importOriginal<typeof import("node:crypto")>();
  return { ...original, scrypt: vi.fn(original.scrypt) };
});

// Only the cost parameters: the call also carries `maxmem`.
const scryptCalls = () =>
  vi.mocked(scrypt).mock.calls.map((call) => {
    const { N, r, p } = call[3] as { N: number; r: number; p: number };
    return { N, r, p };
  });

beforeEach(() => {
  vi.mocked(scrypt).mockClear();
});

const BASE64URL = /^[A-Za-z0-9_-]+$/;

describe("the dummy hash used for an unknown username", () => {
  const dummy = dummyHashFor();
  const [scheme, N, r, p, salt, key] = dummy.split("$");

  it("has the six fields of a real hash and the production parameters", () => {
    expect(dummy.split("$")).toHaveLength(6);
    expect(scheme).toBe("scrypt");
    expect([Number(N), Number(r), Number(p)]).toEqual([
      PRODUCTION_SCRYPT.N,
      PRODUCTION_SCRYPT.r,
      PRODUCTION_SCRYPT.p,
    ]);
  });

  it("has a 16-byte salt and a 64-byte key in canonical base64url", () => {
    expect(salt).toMatch(BASE64URL);
    expect(key).toMatch(BASE64URL);
    expect(Buffer.from(salt!, "base64url")).toHaveLength(16);
    expect(Buffer.from(key!, "base64url")).toHaveLength(64);
    // Decoding and encoding again gives the same text: nothing is cut or padded.
    expect(Buffer.from(salt!, "base64url").toString("base64url")).toBe(salt);
    expect(Buffer.from(key!, "base64url").toString("base64url")).toBe(key);
  });

  it("is accepted by verifyPassword as a hash to compute, not rejected early", async () => {
    expect(await verifyPassword("some password to try", dummy)).toBe(false);
    expect(scryptCalls()).toEqual([PRODUCTION_SCRYPT]);
  });

  it("is built with the parameters it is given when a test passes cheap ones", async () => {
    const cheap = { N: 16, r: 1, p: 1 };
    const built = dummyHashFor(cheap);
    const parts = built.split("$");
    expect(parts).toHaveLength(6);
    expect(parts.slice(0, 4)).toEqual(["scrypt", "16", "1", "1"]);
    expect(Buffer.from(parts[4]!, "base64url")).toHaveLength(16);
    expect(Buffer.from(parts[5]!, "base64url")).toHaveLength(64);
    vi.mocked(scrypt).mockClear();
    await verifyPassword("x", built);
    expect(scryptCalls()).toEqual([cheap]);
  });

  it("is a contrast to a malformed hash, which is refused without any scrypt work", async () => {
    // If the constant were damaged it would behave like this, and the cost of an
    // unknown username would drop to nothing. The tests above would catch it.
    expect(await verifyPassword("x", "scrypt$131072$8$1$AAAA")).toBe(false);
    expect(await verifyPassword("x", "scrypt$131072$8$1$$")).toBe(false);
    expect(scryptCalls()).toEqual([]);
  });
});

describe("POST /auth/login with an unknown username", () => {
  function productionApp() {
    const db = createTestDb();
    // No `hashing` option: the production parameters and the production dummy hash.
    const app = createApp(db, { config: testConfig, clock: createClock() });
    return { db, app };
  }

  it("runs one full production scrypt, like a known username with a wrong password", async () => {
    const { app } = productionApp();
    const res = await request(app).post("/auth/login").send({ username: "nobody", password: "wrong password here" });
    expect(res.status).toBe(401);
    expect(scryptCalls()).toEqual([PRODUCTION_SCRYPT]);
  });

  it("runs exactly one scrypt for a known username too, with the parameters stored in its hash", async () => {
    const { app, db } = productionApp();
    await insertAccountWithPassword(db, "correct horse battery", { username: "alice" });
    vi.mocked(scrypt).mockClear();
    const res = await request(app).post("/auth/login").send({ username: "alice", password: "wrong password here" });
    expect(res.status).toBe(401);
    expect(scryptCalls()).toEqual([{ N: 16, r: 1, p: 1 }]); // the test helper stores a cheap hash
  });
});
