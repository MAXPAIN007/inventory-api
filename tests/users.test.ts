import request from "supertest";
import { describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { requireRole } from "../src/auth/middleware.js";
import { users } from "../src/db/schema.js";
import {
  createClock,
  insertAccount,
  insertSession,
  NOW,
  testConfig,
  testHashing,
} from "./helpers/auth.js";
import { createTestDb } from "./helpers/db.js";
import express from "express";

const PASSWORD = "correct horse battery";

function setup() {
  const db = createTestDb();
  const clock = createClock();
  const app = createApp(db, { config: testConfig, clock, hashing: testHashing });
  const cookieFor = (role: "admin" | "manager" | "viewer", username = role) =>
    `sid=${insertSession(db, insertAccount(db, { username, role }))}`;
  return { db, clock, app, cookieFor };
}

const valid = { username: "bob", password: PASSWORD, role: "manager" };

describe("requireRole", () => {
  function appWith(auth: unknown) {
    const app = express();
    app.use((req, _res, next) => {
      req.auth = auth as never;
      next();
    });
    app.get("/x", requireRole("admin", "manager"), (_req, res) => {
      res.json({ ok: true });
    });
    return app;
  }

  it("lets an allowed Role through", async () => {
    await request(appWith({ user: { role: "manager" } })).get("/x").expect(200);
  });

  it("answers 403 forbidden for another Role", async () => {
    const res = await request(appWith({ user: { role: "viewer" } })).get("/x").expect(403);
    expect(res.body).toEqual({ error: "forbidden" });
  });

  it("answers 401 when nobody is signed in", async () => {
    const res = await request(appWith(undefined)).get("/x").expect(401);
    expect(res.body).toEqual({ error: "unauthorized" });
  });
});

describe("access control of /users", () => {
  const routes = [
    (app: express.Express) => request(app).post("/users").send(valid),
    (app: express.Express) => request(app).get("/users"),
    (app: express.Express) => request(app).get("/users/1"),
  ];

  it.each([0, 1, 2])("route %i answers 401 to an anonymous caller", async (i) => {
    const { app } = setup();
    const res = await routes[i]!(app).expect(401);
    expect(res.body).toEqual({ error: "unauthorized" });
  });

  it.each(["manager", "viewer"] as const)("answers 403 to a %s on every route", async (role) => {
    const { app, cookieFor, db } = setup();
    const cookie = cookieFor(role);
    for (const route of routes) {
      const res = await route(app).set("Cookie", cookie).expect(403);
      expect(res.body).toEqual({ error: "forbidden" });
    }
    // The Role check runs before the body is read: nothing was created.
    expect(db.select().from(users).all()).toHaveLength(1);
  });

  it("checks the Role before the media type", async () => {
    const { app, cookieFor } = setup();
    await request(app)
      .post("/users")
      .set("Cookie", cookieFor("viewer"))
      .set("Content-Type", "text/plain")
      .send("x")
      .expect(403);
  });
});

describe("POST /users", () => {
  it("creates an Account and returns it without the hash", async () => {
    const { app, cookieFor, clock } = setup();
    const cookie = cookieFor("admin");
    clock.now = NOW + 5000;
    const res = await request(app).post("/users").set("Cookie", cookie).send(valid).expect(201);
    expect(res.body).toEqual({
      id: expect.any(Number),
      username: "bob",
      role: "manager",
      isActive: true,
      createdAt: NOW + 5000,
      updatedAt: NOW + 5000,
    });
    expect(JSON.stringify(res.body)).not.toMatch(/hash/i);
  });

  it("creates an Account that can sign in with the given password and Role", async () => {
    const { app, cookieFor } = setup();
    await request(app)
      .post("/users")
      .set("Cookie", cookieFor("admin"))
      .send({ ...valid, role: "viewer" })
      .expect(201);
    const login = await request(app)
      .post("/auth/login")
      .send({ username: "bob", password: PASSWORD })
      .expect(200);
    expect(login.body.user).toMatchObject({ username: "bob", role: "viewer" });
  });

  it("stores the username in lower case", async () => {
    const { app, cookieFor } = setup();
    const res = await request(app)
      .post("/users")
      .set("Cookie", cookieFor("admin"))
      .send({ ...valid, username: "BoB" })
      .expect(201);
    expect(res.body.username).toBe("bob");
  });

  it.each([
    ["missing username", { password: PASSWORD, role: "viewer" }],
    ["missing password", { username: "bob", role: "viewer" }],
    ["missing role", { username: "bob", password: PASSWORD }],
    ["unknown role", { ...valid, role: "owner" }],
    ["role of wrong type", { ...valid, role: 1 }],
    ["short username", { ...valid, username: "ab" }],
    ["bad username characters", { ...valid, username: "bob smith" }],
    ["short password", { ...valid, password: "short" }],
    ["password equal to username", { ...valid, username: "same-same-same", password: "SAME-same-same" }],
    ["non-object body", ["bob"]],
    ["body of null", null],
  ])("answers 400 invalid_request for %s", async (_name, body) => {
    const { app, cookieFor, db } = setup();
    const res = await request(app)
      .post("/users")
      .set("Cookie", cookieFor("admin"))
      .send(body as object)
      .expect(400);
    expect(res.body).toEqual({ error: "invalid_request" });
    expect(db.select().from(users).all()).toHaveLength(1);
  });

  it("answers 400 for malformed JSON and for no body", async () => {
    const { app, cookieFor } = setup();
    const cookie = cookieFor("admin");
    await request(app)
      .post("/users")
      .set("Cookie", cookie)
      .set("Content-Type", "application/json")
      .send("{oops")
      .expect(400);
    await request(app).post("/users").set("Cookie", cookie).expect(400);
  });

  it("answers 415 when the body is not application/json", async () => {
    const { app, cookieFor } = setup();
    const res = await request(app)
      .post("/users")
      .set("Cookie", cookieFor("admin"))
      .set("Content-Type", "text/plain")
      .send("username=bob")
      .expect(415);
    expect(res.body).toEqual({ error: "unsupported_media_type" });
  });

  it("answers 409 username_taken for a name in any letter case", async () => {
    const { app, cookieFor, db } = setup();
    const cookie = cookieFor("admin");
    await request(app).post("/users").set("Cookie", cookie).send(valid).expect(201);
    for (const username of ["bob", "BOB", "bOb"]) {
      const res = await request(app)
        .post("/users")
        .set("Cookie", cookie)
        .send({ ...valid, username })
        .expect(409);
      expect(res.body).toEqual({ error: "username_taken" });
    }
    expect(db.select().from(users).all()).toHaveLength(2);
  });

  it("answers 409 for two parallel requests with the same name", async () => {
    const { app, cookieFor } = setup();
    const cookie = cookieFor("admin");
    const send = () => request(app).post("/users").set("Cookie", cookie).send(valid);
    const results = await Promise.all([send(), send()]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
  });
});

describe("GET /users and GET /users/:id", () => {
  it("lists all Accounts without the hash", async () => {
    const { app, cookieFor } = setup();
    const cookie = cookieFor("admin");
    await request(app).post("/users").set("Cookie", cookie).send(valid).expect(201);
    const res = await request(app).get("/users").set("Cookie", cookie).expect(200);
    expect(res.body).toHaveLength(2);
    expect(res.body.map((u: { username: string }) => u.username).sort()).toEqual(["admin", "bob"]);
    for (const u of res.body) {
      expect(Object.keys(u).sort()).toEqual(
        ["createdAt", "id", "isActive", "role", "updatedAt", "username"],
      );
    }
  });

  it("shows a Deactivated account with isActive false", async () => {
    const { app, cookieFor, db } = setup();
    const cookie = cookieFor("admin");
    const id = insertAccount(db, { username: "gone", role: "viewer", isActive: 0 });
    const res = await request(app).get(`/users/${id}`).set("Cookie", cookie).expect(200);
    expect(res.body).toMatchObject({ id, username: "gone", isActive: false });
  });

  it("returns one Account by id", async () => {
    const { app, cookieFor } = setup();
    const cookie = cookieFor("admin");
    const created = await request(app).post("/users").set("Cookie", cookie).send(valid);
    const res = await request(app).get(`/users/${created.body.id}`).set("Cookie", cookie).expect(200);
    expect(res.body).toEqual(created.body);
  });

  it.each(["9999", "abc", "1.5", "-1", "1e2", "0x1", "99999999999999999999"])(
    "answers 404 not_found for id %s",
    async (id) => {
      const { app, cookieFor } = setup();
      const res = await request(app)
        .get(`/users/${id}`)
        .set("Cookie", cookieFor("admin"))
        .expect(404);
      expect(res.body).toEqual({ error: "not_found" });
    },
  );
});
