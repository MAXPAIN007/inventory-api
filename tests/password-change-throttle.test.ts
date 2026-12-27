import { eq } from "drizzle-orm";
import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import { ServerBusyError } from "../src/auth/concurrency.js";
import { verifyPassword } from "../src/auth/passwords.js";
import { BLOCK_MS, MAX_FAILURES_PER_ADDRESS } from "../src/auth/login-throttle.js";
import { users } from "../src/db/schema.js";
import { createTestApp } from "./helpers/app.js";
import { insertAccountWithPassword, insertSession, testConfig } from "./helpers/auth.js";

// Passes every call through, so a test can make one check report a busy server.
vi.mock("../src/auth/passwords.js", async (importOriginal) => {
  const original = await importOriginal<typeof import("../src/auth/passwords.js")>();
  return { ...original, verifyPassword: vi.fn(original.verifyPassword) };
});

const PASSWORD = "correct horse battery";
const NEW_PASSWORD = "a brand new passphrase";

function setup(config = testConfig) {
  const ctx = createTestApp(config);
  const account = async (username: string) => {
    const id = await insertAccountWithPassword(ctx.db, PASSWORD, { username });
    return { id, session: () => `sid=${insertSession(ctx.db, id)}` };
  };
  const change = (cookie: string, currentPassword: string, forwardedFor?: string) => {
    const req = request(ctx.app).put("/auth/password").set("Cookie", cookie);
    if (forwardedFor) req.set("X-Forwarded-For", forwardedFor);
    return req.send({ currentPassword, newPassword: NEW_PASSWORD });
  };
  const hashOf = (id: number) => ctx.db.select().from(users).where(eq(users.id, id)).get()!.passwordHash;
  return { ...ctx, account, change, hashOf };
}

async function wrongTimes(
  change: ReturnType<typeof setup>["change"],
  cookie: () => string,
  times: number,
) {
  for (let i = 0; i < times; i++) {
    expect((await change(cookie(), "wrong current password")).status).toBe(403);
  }
}

describe("PUT /auth/password throttle", () => {
  it("blocks the sixth attempt after five wrong current passwords, with Retry-After", async () => {
    const { account, change } = setup();
    const alice = await account("alice");
    const cookie = alice.session();
    await wrongTimes(change, () => cookie, 5);

    const res = await change(cookie, "wrong current password");

    expect(res.status).toBe(429);
    expect(res.body).toEqual({ error: "too_many_attempts" });
    expect(res.headers["retry-after"]).toBe("900");
  });

  it("refuses even the correct current password while blocked, and changes nothing", async () => {
    const { account, change, hashOf } = setup();
    const alice = await account("alice");
    const before = hashOf(alice.id);
    await wrongTimes(change, alice.session, 5);

    expect((await change(alice.session(), PASSWORD)).status).toBe(429);
    expect(hashOf(alice.id)).toBe(before);
  });

  it("cannot be avoided with another Session of the same Account", async () => {
    const { account, change } = setup();
    const alice = await account("alice");
    await wrongTimes(change, alice.session, 5);

    expect((await change(alice.session(), PASSWORD)).status).toBe(429);
  });

  it("cannot be avoided by changing the address", async () => {
    const { account, change } = setup({ ...testConfig, trustProxy: 1 });
    const alice = await account("alice");
    for (let i = 0; i < 5; i++) {
      expect((await change(alice.session(), "wrong current password", `203.0.113.${i + 1}`)).status).toBe(403);
    }

    expect((await change(alice.session(), PASSWORD, "198.51.100.9")).status).toBe(429);
  });

  it("does not block another Account", async () => {
    const { account, change } = setup();
    const alice = await account("alice");
    const bob = await account("bob");
    await wrongTimes(change, alice.session, 5);

    expect((await change(bob.session(), PASSWORD)).status).toBe(204);
  });

  it("lifts the block after 15 minutes", async () => {
    const { account, change, clock } = setup();
    const alice = await account("alice");
    await wrongTimes(change, alice.session, 5);
    clock.now += BLOCK_MS - 1;
    expect((await change(alice.session(), PASSWORD)).status).toBe(429);
    clock.now += 1;
    expect((await change(alice.session(), PASSWORD)).status).toBe(204);
  });

  it("starts again from zero after a correct current password", async () => {
    const { account, change, db } = setup();
    const alice = await account("alice");
    await wrongTimes(change, alice.session, 4);
    expect((await change(alice.session(), PASSWORD)).status).toBe(204);

    // The password is now NEW_PASSWORD, so PASSWORD is wrong. A fresh Session is needed.
    const fresh = () => `sid=${insertSession(db, alice.id)}`;
    await wrongTimes(change, fresh, 5);
    expect((await change(fresh(), "wrong current password")).status).toBe(429);
  });

  it("does not count a request with an invalid body", async () => {
    const { account, change, app } = setup();
    const alice = await account("alice");
    for (let i = 0; i < 8; i++) {
      await request(app)
        .put("/auth/password")
        .set("Cookie", alice.session())
        .send({ currentPassword: "x" })
        .expect(400);
    }

    expect((await change(alice.session(), PASSWORD)).status).toBe(204);
  });

  it("does not count a request without a Session", async () => {
    const { account, change, app } = setup();
    const alice = await account("alice");
    for (let i = 0; i < 8; i++) {
      await request(app)
        .put("/auth/password")
        .send({ currentPassword: "x", newPassword: NEW_PASSWORD })
        .expect(401);
    }

    expect((await change(alice.session(), PASSWORD)).status).toBe(204);
  });

  it("blocks an address that spreads failures over many Accounts", async () => {
    const { account, change } = setup();
    const accounts = [];
    for (let i = 0; i < 7; i++) accounts.push(await account(`user${i}`));
    for (const acc of accounts.slice(0, 6)) await wrongTimes(change, acc.session, 5);

    // 6 Accounts x 5 failures = 30 from one address. A seventh Account is refused too.
    expect(6 * 5).toBe(MAX_FAILURES_PER_ADDRESS);
    expect((await change(accounts[6]!.session(), PASSWORD)).status).toBe(429);
  });

  it("shares the address counters with sign-in", async () => {
    const { account, change, app } = setup();
    const alice = await account("alice");
    for (let i = 0; i < MAX_FAILURES_PER_ADDRESS - 1; i++) {
      await request(app)
        .post("/auth/login")
        .send({ username: `guess${i}`, password: "wrong password here" })
        .expect(401);
    }
    expect((await change(alice.session(), "wrong current password")).status).toBe(403); // the 30th

    const res = await request(app)
      .post("/auth/login")
      .send({ username: "alice", password: PASSWORD });
    expect(res.status).toBe(429);
  });
});

describe("PUT /auth/password when the server is busy", () => {
  it("does not count a request refused with 503", async () => {
    const { account, change } = setup();
    const alice = await account("alice");
    const original = (await vi.importActual<typeof import("../src/auth/passwords.js")>(
      "../src/auth/passwords.js",
    )).verifyPassword;
    vi.mocked(verifyPassword).mockRejectedValue(new ServerBusyError());
    for (let i = 0; i < 8; i++) {
      const res = await change(alice.session(), PASSWORD);
      expect(res.status).toBe(503);
      expect(res.headers["retry-after"]).toBe("1");
    }
    vi.mocked(verifyPassword).mockReset();
    vi.mocked(verifyPassword).mockImplementation(original);

    expect((await change(alice.session(), PASSWORD)).status).toBe(204);
  });
});
