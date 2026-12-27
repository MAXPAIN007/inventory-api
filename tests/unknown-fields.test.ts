import request from "supertest";
import { describe, expect, it } from "vitest";
import { insertAccountWithPassword } from "./helpers/auth.js";
import { createTestApp, insertProduct } from "./helpers/app.js";

const PASSWORD = "correct horse battery";

// Every JSON body endpoint answers 400 invalid_request to a field it does not know.
describe("unknown fields in a JSON body", () => {
  type Ctx = ReturnType<typeof createTestApp> & { productId: number };
  const endpoints: Array<{
    name: string;
    send: (ctx: Ctx) => request.Test;
  }> = [
    {
      name: "POST /auth/login",
      send: ({ app }) =>
        request(app).post("/auth/login").send({ username: "alice", password: PASSWORD, extra: 1 }),
    },
    {
      name: "PUT /auth/password",
      send: ({ app, cookieFor }) =>
        request(app)
          .put("/auth/password")
          .set("Cookie", cookieFor("viewer"))
          .send({ currentPassword: PASSWORD, newPassword: "a brand new passphrase", extra: 1 }),
    },
    {
      name: "POST /users",
      send: ({ app, cookieFor }) =>
        request(app)
          .post("/users")
          .set("Cookie", cookieFor("admin"))
          .send({ username: "bob", password: PASSWORD, role: "viewer", isAdmin: true }),
    },
    {
      name: "PATCH /users/:id",
      send: ({ app, cookieFor, accounts }) => {
        const cookie = cookieFor("admin");
        cookieFor("viewer");
        return request(app)
          .patch(`/users/${accounts.viewer}`)
          .set("Cookie", cookie)
          .send({ role: "manager", extra: 1 });
      },
    },
    {
      name: "PUT /users/:id/password",
      send: ({ app, cookieFor, accounts }) => {
        const cookie = cookieFor("admin");
        cookieFor("viewer");
        return request(app)
          .put(`/users/${accounts.viewer}/password`)
          .set("Cookie", cookie)
          .send({ newPassword: "a brand new passphrase", extra: 1 });
      },
    },
    {
      name: "POST /products",
      send: ({ app, cookieFor }) =>
        request(app)
          .post("/products")
          .set("Cookie", cookieFor("admin"))
          .send({ sku: "a-2", name: "n", unit: "u", extra: 1 }),
    },
    {
      name: "PATCH /products/:id",
      send: ({ app, cookieFor, productId }) =>
        request(app)
          .patch(`/products/${productId}`)
          .set("Cookie", cookieFor("admin"))
          .send({ name: "n", extra: 1 }),
    },
    {
      name: "POST /products/:id/receipts",
      send: ({ app, cookieFor, productId }) =>
        request(app)
          .post(`/products/${productId}/receipts`)
          .set("Cookie", cookieFor("admin"))
          .send({ quantity: 1, extra: 1 }),
    },
    {
      name: "POST /products/:id/write-offs",
      send: ({ app, cookieFor, productId }) =>
        request(app)
          .post(`/products/${productId}/write-offs`)
          .set("Cookie", cookieFor("admin"))
          .send({ quantity: 1, extra: 1 }),
    },
  ];

  it.each(endpoints)("$name answers 400 invalid_request", async ({ send }) => {
    const ctx = createTestApp();
    await insertAccountWithPassword(ctx.db, PASSWORD, { username: "alice" });
    const productId = insertProduct(ctx.db, { quantity: 5 });
    const res = await send({ ...ctx, productId });
    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error: "invalid_request" });
  });

  it("creates no Account for POST /users with an extra field", async () => {
    const { app, cookieFor, db } = createTestApp();
    await request(app)
      .post("/users")
      .set("Cookie", cookieFor("admin"))
      .send({ username: "bob", password: PASSWORD, role: "viewer", isAdmin: true })
      .expect(400);
    const names = db.$client.prepare("SELECT username FROM users").all();
    expect(names).toEqual([{ username: "admin" }]);
  });

  it("still accepts the same bodies without the extra field", async () => {
    const { app, cookieFor } = createTestApp();
    await request(app)
      .post("/users")
      .set("Cookie", cookieFor("admin"))
      .send({ username: "bob", password: PASSWORD, role: "viewer" })
      .expect(201);
  });
});
