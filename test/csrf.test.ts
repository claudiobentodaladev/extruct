import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import { loginSession, sessionAuth } from "../src";
import { createCsrfProtection } from "../src/csrf";
import { makeApp } from "./helpers";

beforeEach(() => void vi.spyOn(console, "error").mockImplementation(() => undefined));
afterEach(() => vi.restoreAllMocks());

const secret = "c".repeat(40);
const build = (csrfOptions: Partial<Parameters<typeof createCsrfProtection>[0]> = {}) => {
  const csrf = createCsrfProtection({ secret, ...csrfOptions });
  return makeApp({ session: { secret: "s".repeat(40) }, cookieParser: {} }, (a) => {
    a.get("/csrf-token", csrf.tokenHandler);
    a.use(csrf.protect);
    a.post("/login", async (q, r) => { await loginSession(q, { id: 1 }); r.json({ ok: true }); });
    a.post("/transfer", sessionAuth(), (_q, r) => void r.json({ moved: true }));
    a.get("/safe", (_q, r) => void r.json({ ok: true }));
  }, { includeCode: true });
};

describe("CSRF protection", () => {
  it("does not check safe methods", async () => {
    expect((await request(build()).get("/safe")).status).toBe(200);
  });

  it("rejects state-changing requests without a token (403, stable code)", async () => {
    const agent = request.agent(build());
    const res = await agent.post("/transfer");
    expect(res.status).toBe(403);
    expect(res.body.code).toBe("CSRF_TOKEN_INVALID");
  });

  it("accepts a request carrying the issued token in the header, bound to the session", async () => {
    const agent = request.agent(build());
    const { body } = await agent.get("/csrf-token");
    expect(body.csrfToken).toBeTruthy();
    expect((await agent.post("/login").set("x-csrf-token", body.csrfToken)).status).toBe(200);
    // Login regenerated the session: the old token is bound to the old session id and must now fail.
    expect((await agent.post("/transfer").set("x-csrf-token", body.csrfToken)).status).toBe(403);
    const fresh = await agent.get("/csrf-token");
    expect((await agent.post("/transfer").set("x-csrf-token", fresh.body.csrfToken)).status).toBe(200);
  });

  it("rejects a token issued for a different session", async () => {
    const app = build();
    const a = request.agent(app), b = request.agent(app);
    const tokenA = (await a.get("/csrf-token")).body.csrfToken;
    await b.get("/csrf-token");
    expect((await b.post("/login").set("x-csrf-token", tokenA)).status).toBe(403);
  });

  it("accepts the token from the body field `_csrf` (classic forms)", async () => {
    const agent = request.agent(build());
    const { body } = await agent.get("/csrf-token");
    expect((await agent.post("/login").type("form").send({ _csrf: body.csrfToken })).status).toBe(200);
  });

  it("cookie flags are safe by default", async () => {
    const res = await request(build()).get("/csrf-token");
    const cookie = (res.headers["set-cookie"] as unknown as string[]).find((c) => c.startsWith("extruct.csrf"))!;
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/SameSite=Lax/i);
  });

  it("skipBearerRequests exempts Bearer-authenticated calls only", async () => {
    const app = build({ skipBearerRequests: true });
    expect((await request(app).post("/transfer").set("Authorization", "Bearer abc")).status).toBe(401); // passed CSRF, failed auth
    expect((await request(app).post("/transfer")).status).toBe(403);
  });

  it("skip() can exempt webhook routes", async () => {
    const app = build({ skip: (r) => r.path === "/login" });
    expect((await request(app).post("/login")).status).toBe(200);
  });

  it("explains misconfiguration when no session exists", async () => {
    const csrf = createCsrfProtection({ secret });
    const app = makeApp({}, (a) => { a.use(csrf.protect); a.post("/x", (_q, r) => void r.json({})); });
    expect((await request(app).post("/x")).status).toBe(500);
  });
});
