import request from "supertest";
import { describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import type { Config } from "../src/config.js";
import { sessions } from "../src/db/schema.js";
import {
  createClock,
  hashToken,
  insertAccountWithPassword,
  insertSession,
  testConfig,
  testHashing,
} from "./helpers/auth.js";
import { createTestDb } from "./helpers/db.js";

const PASSWORD = "correct horse battery";

function setup(config: Partial<Config> = {}) {
  const db = createTestDb();
  const clock = createClock();
  const app = createApp(db, { config: { ...testConfig, ...config }, clock, hashing: testHashing });
  return { db, clock, app };
}

type App = ReturnType<typeof setup>["app"];

function login(app: App, username = "alice", cookie?: string) {
  const req = request(app).post("/auth/login");
  if (cookie !== undefined) req.set("Cookie", cookie);
  return req.send({ username, password: PASSWORD });
}

function setCookies(res: request.Response): string[] {
  return (res.headers["set-cookie"] as unknown as string[] | undefined) ?? [];
}

function sidOf(res: request.Response): string {
  return /^sid=([^;]*)/.exec(setCookies(res)[0] ?? "")?.[1] ?? "";
}

describe("POST /auth/logout", () => {
  it("signs out: 204, the Session row is gone, and the old cookie stops working", async () => {
    const { app, db } = setup();
    await insertAccountWithPassword(db, PASSWORD);
    const token = sidOf(await login(app));
    const cookie = `sid=${token}`;

    const res = await request(app).post("/auth/logout").set("Cookie", cookie);

    expect(res.status).toBe(204);
    expect(res.text).toBe("");
    expect(db.select().from(sessions).all()).toHaveLength(0);
    expect((await request(app).get("/auth/me").set("Cookie", cookie)).status).toBe(401);
  });

  it("clears the cookie with the same attributes", async () => {
    const { app, db } = setup();
    await insertAccountWithPassword(db, PASSWORD);
    const cookie = `sid=${sidOf(await login(app))}`;

    const res = await request(app).post("/auth/logout").set("Cookie", cookie);
    const header = setCookies(res)[0] ?? "";
    const attrs = header.split("; ");

    expect(attrs[0]).toBe("sid=");
    expect(attrs).toContain("Max-Age=0");
    expect(attrs).toContain("HttpOnly");
    expect(attrs).toContain("SameSite=Strict");
    expect(attrs).toContain("Path=/");
    expect(attrs).not.toContain("Secure");
  });

  it("adds Secure to the clearing cookie when configured", async () => {
    const { app, db } = setup({ cookieSecure: true });
    await insertAccountWithPassword(db, PASSWORD);
    const cookie = `sid=${sidOf(await login(app))}`;

    const res = await request(app).post("/auth/logout").set("Cookie", cookie);
    expect(setCookies(res)[0]).toContain("; Secure");
  });

  it("returns 401 without a valid Session", async () => {
    const { app } = setup();
    for (const cookie of [undefined, "sid=unknown", "sid=", "other=1"]) {
      const req = request(app).post("/auth/logout");
      if (cookie !== undefined) req.set("Cookie", cookie);
      const res = await req;
      expect(res.status).toBe(401);
      expect(res.body).toEqual({ error: "unauthorized" });
    }
  });

  it("returns 401 for an expired Session", async () => {
    const { app, db, clock } = setup();
    await insertAccountWithPassword(db, PASSWORD);
    const cookie = `sid=${sidOf(await login(app))}`;
    clock.now += 7 * 24 * 60 * 60 * 1000;

    expect((await request(app).post("/auth/logout").set("Cookie", cookie)).status).toBe(401);
  });

  it("needs no JSON body and no Content-Type, and ignores a body it does not read", async () => {
    const { app, db } = setup();
    await insertAccountWithPassword(db, PASSWORD);

    const bare = `sid=${sidOf(await login(app))}`;
    expect((await request(app).post("/auth/logout").set("Cookie", bare)).status).toBe(204);

    const withText = `sid=${sidOf(await login(app))}`;
    const res = await request(app)
      .post("/auth/logout")
      .set("Cookie", withText)
      .set("Content-Type", "text/plain")
      .send("ignored");
    expect(res.status).toBe(204);
  });

  it("deletes only the current Session; another Session of the Account keeps working", async () => {
    const { app, db } = setup();
    await insertAccountWithPassword(db, PASSWORD);
    const phone = `sid=${sidOf(await login(app))}`;
    const desktop = `sid=${sidOf(await login(app))}`;

    await request(app).post("/auth/logout").set("Cookie", phone);

    expect((await request(app).get("/auth/me").set("Cookie", phone)).status).toBe(401);
    expect((await request(app).get("/auth/me").set("Cookie", desktop)).status).toBe(200);
    expect(db.select().from(sessions).all()).toHaveLength(1);
  });
});

describe("several Sessions", () => {
  it("lets one Account hold many Sessions at once", async () => {
    const { app, db } = setup();
    await insertAccountWithPassword(db, PASSWORD);

    const cookies: string[] = [];
    for (let i = 0; i < 12; i++) cookies.push(`sid=${sidOf(await login(app))}`);

    expect(new Set(cookies).size).toBe(12);
    expect(db.select().from(sessions).all()).toHaveLength(12);
    for (const cookie of cookies) {
      expect((await request(app).get("/auth/me").set("Cookie", cookie)).status).toBe(200);
    }
  });
});

describe("signing in with an old Session cookie", () => {
  it("deletes the old Session and issues a new token", async () => {
    const { app, db } = setup();
    await insertAccountWithPassword(db, PASSWORD);
    const oldToken = sidOf(await login(app));

    const res = await login(app, "alice", `sid=${oldToken}`);
    const newToken = sidOf(res);

    expect(res.status).toBe(200);
    expect(newToken).not.toBe(oldToken);
    const rows = db.select().from(sessions).all();
    expect(rows.map((r) => r.tokenHash)).toEqual([hashToken(newToken)]);
    expect((await request(app).get("/auth/me").set("Cookie", `sid=${oldToken}`)).status).toBe(401);
    expect((await request(app).get("/auth/me").set("Cookie", `sid=${newToken}`)).status).toBe(200);
  });

  it("leaves Sessions on other devices untouched", async () => {
    const { app, db } = setup();
    await insertAccountWithPassword(db, PASSWORD);
    const other = sidOf(await login(app));
    const mine = sidOf(await login(app));

    await login(app, "alice", `sid=${mine}`);

    expect(db.select().from(sessions).all()).toHaveLength(2);
    expect((await request(app).get("/auth/me").set("Cookie", `sid=${other}`)).status).toBe(200);
  });

  it.each(["sid=", "sid=%%%", "sid=unknown-token", "other=1", "garbage", "sid=a=b;;sid"])(
    "ignores a malformed or unknown cookie %j",
    async (cookie) => {
      const { app, db } = setup();
      await insertAccountWithPassword(db, PASSWORD);
      const existing = sidOf(await login(app));

      const res = await login(app, "alice", cookie);

      expect(res.status).toBe(200);
      expect(db.select().from(sessions).all()).toHaveLength(2);
      expect((await request(app).get("/auth/me").set("Cookie", `sid=${existing}`)).status).toBe(200);
    },
  );

  it("keeps the old Session when the sign-in fails", async () => {
    const { app, db } = setup();
    await insertAccountWithPassword(db, PASSWORD);
    const old = sidOf(await login(app));

    const res = await request(app)
      .post("/auth/login")
      .set("Cookie", `sid=${old}`)
      .send({ username: "alice", password: "the wrong password" });

    expect(res.status).toBe(401);
    expect((await request(app).get("/auth/me").set("Cookie", `sid=${old}`)).status).toBe(200);
  });

  it("also removes an expired old Session", async () => {
    const { app, db } = setup();
    const id = await insertAccountWithPassword(db, PASSWORD);
    const old = insertSession(db, id, { expiresAt: 1 });

    await login(app, "alice", `sid=${old}`);

    expect(db.select().from(sessions).all()).toHaveLength(1);
  });
});
