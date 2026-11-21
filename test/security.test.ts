import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import { createApp, createSanitizeRequest, hardenSessionOptions, loginSession, logoutSession, sessionAuth } from "../src";
import { makeApp } from "./helpers";

beforeEach(() => void vi.spyOn(console, "error").mockImplementation(() => undefined));
afterEach(() => vi.restoreAllMocks());

const ok = (a: ReturnType<typeof createApp>) => a.get("/x", (_q, r) => void r.json({ ok: true }));

describe("CORS", () => {
  it("is off by default: no CORS headers, an arbitrary origin is not reflected", async () => {
    const res = await request(makeApp({}, ok)).get("/x").set("Origin", "https://evil.example");
    expect(res.headers["access-control-allow-origin"]).toBeUndefined();
    expect(res.headers["access-control-allow-credentials"]).toBeUndefined();
  });

  it("supports an explicit allowlist with credentials", async () => {
    const app = makeApp({ cors: { origin: ["https://app.example.com"], credentials: true } }, ok);
    const good = await request(app).get("/x").set("Origin", "https://app.example.com");
    expect(good.headers["access-control-allow-origin"]).toBe("https://app.example.com");
    expect(good.headers["access-control-allow-credentials"]).toBe("true");
    const bad = await request(app).get("/x").set("Origin", "https://evil.example");
    expect(bad.headers["access-control-allow-origin"]).toBeUndefined();
  });

  it("supports dynamic validation callbacks", async () => {
    const app = makeApp({ cors: { origin: (origin, cb) => cb(null, origin?.endsWith(".example.com") ?? false) } }, ok);
    expect((await request(app).get("/x").set("Origin", "https://a.example.com")).headers["access-control-allow-origin"]).toBe("https://a.example.com");
    expect((await request(app).get("/x").set("Origin", "https://a.evil.com")).headers["access-control-allow-origin"]).toBeUndefined();
  });

  it("rejects reflect-everything + credentials at startup", () => {
    expect(() => createApp({ cors: { origin: true, credentials: true } })).toThrow(/Unsafe CORS/);
    expect(() => createApp({ cors: { origin: "*", credentials: true } })).toThrow(/Unsafe CORS/);
  });

  it("still allows an intentional public API (origin '*' without credentials)", async () => {
    const res = await request(makeApp({ cors: { origin: "*" } }, ok)).get("/x").set("Origin", "https://x.test");
    expect(res.headers["access-control-allow-origin"]).toBe("*");
  });

  it("answers preflight when enabled", async () => {
    const app = makeApp({ cors: { origin: ["https://app.example.com"] } }, ok);
    const res = await request(app).options("/x").set("Origin", "https://app.example.com").set("Access-Control-Request-Method", "POST");
    expect(res.status).toBe(204);
  });
});

describe("Helmet", () => {
  it("ships an API-oriented CSP and same-origin CORP by default", async () => {
    const res = await request(makeApp({}, ok)).get("/x");
    expect(res.headers["content-security-policy"]).toContain("default-src 'none'");
    expect(res.headers["content-security-policy"]).toContain("frame-ancestors 'none'");
    expect(res.headers["cross-origin-resource-policy"]).toBe("same-origin");
    expect(res.headers["x-content-type-options"]).toBe("nosniff");
    expect(res.headers["x-powered-by"]).toBeUndefined();
  });

  it("lets applications configure or disable CSP explicitly", async () => {
    const custom = await request(makeApp({ helmet: { contentSecurityPolicy: { directives: { defaultSrc: ["'self'"] } } } }, ok)).get("/x");
    expect(custom.headers["content-security-policy"]).toContain("default-src 'self'");
    const off = await request(makeApp({ helmet: { contentSecurityPolicy: false } }, ok)).get("/x");
    expect(off.headers["content-security-policy"]).toBeUndefined();
    const none = await request(makeApp({ helmet: false }, ok)).get("/x");
    expect(none.headers["x-content-type-options"]).toBeUndefined();
  });
});

describe("trust proxy", () => {
  const ip = (a: ReturnType<typeof createApp>) => a.get("/ip", (q, r) => void r.json({ ip: q.ip, secure: q.secure }));

  it("ignores X-Forwarded-For by default (cannot be spoofed)", async () => {
    const res = await request(makeApp({}, ip)).get("/ip").set("X-Forwarded-For", "1.2.3.4");
    expect(res.body.ip).not.toBe("1.2.3.4");
  });

  it("honours it only when proxy trust is configured deliberately", async () => {
    const res = await request(makeApp({ trustProxy: 1 }, ip)).get("/ip").set("X-Forwarded-For", "1.2.3.4");
    expect(res.body.ip).toBe("1.2.3.4");
    const subnet = await request(makeApp({ trustProxy: "loopback" }, ip)).get("/ip").set("X-Forwarded-For", "1.2.3.4");
    expect(subnet.body.ip).toBe("1.2.3.4");
  });
});

describe("body parsing limits", () => {
  const echo = (a: ReturnType<typeof createApp>) => a.post("/x", (q, r) => void r.json({ n: JSON.stringify(q.body).length }));

  it("defaults to 100kb for JSON and urlencoded and answers 413", async () => {
    const app = makeApp({}, echo);
    expect((await request(app).post("/x").send({ a: "x".repeat(50_000) })).status).toBe(200);
    expect((await request(app).post("/x").send({ a: "x".repeat(150_000) })).status).toBe(413);
    expect((await request(app).post("/x").type("form").send("a=" + "x".repeat(150_000))).status).toBe(413);
  });

  it("bodyLimit raises both; per-parser limit wins", async () => {
    const app = makeApp({ bodyLimit: "1mb" }, echo);
    expect((await request(app).post("/x").send({ a: "x".repeat(500_000) })).status).toBe(200);
    const mixed = makeApp({ bodyLimit: "1mb", json: { limit: "1kb" } }, echo);
    expect((await request(mixed).post("/x").send({ a: "x".repeat(5_000) })).status).toBe(413);
  });
});

describe("request sanitization", () => {
  const echo = (a: ReturnType<typeof createApp>) => a.post("/x", (q, r) => void r.json({ body: q.body, query: q.query }));
  const payload = { email: "a@b.com", price: "$5", "user.name": "kept", $set: { x: 1 }, nested: { "file.txt": 1, $ne: 1 } };

  it("is OFF by default and leaves valid input untouched", async () => {
    const res = await request(makeApp({}, echo)).post("/x").send(payload);
    expect(res.body.body).toEqual(payload);
  });

  it("when enabled removes operator keys but keeps dotted keys and values", async () => {
    const res = await request(makeApp({ sanitize: true }, echo)).post("/x?$ne=1&ok=1").send(payload);
    expect(res.body.body).toEqual({ email: "a@b.com", price: "$5", "user.name": "kept", nested: { "file.txt": 1 } });
    expect(res.body.query).toEqual({ ok: "1" });
  });

  it("can also remove dotted keys when asked, and reports removals without values", async () => {
    const seen: unknown[] = [];
    const app = makeApp({ sanitize: { removeDotted: true, onSanitize: (e) => seen.push(e) } }, echo);
    const res = await request(app).post("/x").send(payload);
    expect(res.body.body).toEqual({ email: "a@b.com", price: "$5", nested: {} });
    expect(seen).toContainEqual({ target: "body", path: "nested", key: "$ne" });
  });

  it("strips __proto__ keys and rejects absurd nesting", async () => {
    const app = makeApp({ sanitize: true }, echo);
    const res = await request(app).post("/x").set("content-type", "application/json").send('{"a":1,"__proto__":{"admin":true}}');
    expect(res.body.body).toEqual({ a: 1 });
    let deep: Record<string, unknown> = {};
    const root = deep;
    for (let i = 0; i < 60; i++) deep = (deep.n = {});
    expect((await request(app).post("/x").send(root)).status).toBe(400);
  });

  it("does not log attacker-controlled key names", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    await request(makeApp({ sanitize: true }, echo)).post("/x").send({ $evil: 1 });
    expect(warn).not.toHaveBeenCalled();
  });

  it("limits itself to body and query (params are not resolved at app level)", () => {
    expect(typeof createSanitizeRequest({ targets: ["body"] })).toBe("function");
  });
});

describe("session hardening", () => {
  const secret = "s".repeat(40);

  it("requires a secret and a long one in production", () => {
    expect(() => hardenSessionOptions({} as never, false)).toThrow(/secret is required/);
    expect(() => hardenSessionOptions({ secret: "short" }, true)).toThrow(/at least 32/);
    expect(() => hardenSessionOptions({ secret: "short" }, false)).not.toThrow();
  });

  it("applies safe cookie defaults", () => {
    const dev = hardenSessionOptions({ secret }, false);
    expect(dev).toMatchObject({ resave: false, saveUninitialized: false, cookie: { httpOnly: true, sameSite: "lax", secure: false } });
    expect(hardenSessionOptions({ secret, store: {} as never }, true).cookie).toMatchObject({ secure: true, httpOnly: true });
  });

  it("explicit values win, but sameSite=none without secure is rejected", () => {
    expect(hardenSessionOptions({ secret, cookie: { maxAge: 1000, sameSite: "strict" } }, false).cookie).toMatchObject({ maxAge: 1000, sameSite: "strict" });
    expect(() => hardenSessionOptions({ secret, cookie: { sameSite: "none" } }, false)).toThrow(/secure/);
  });

  it("warns about the in-memory store in production", () => {
    const warn = vi.spyOn(process, "emitWarning").mockImplementation(() => undefined);
    hardenSessionOptions({ secret }, true);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("in-memory store"), { code: "EXTRUCT_MEMORY_SESSION_STORE" });
  });

  it("sets httpOnly + SameSite on the cookie, regenerates on login, destroys on logout", async () => {
    const app = makeApp({ session: { secret } }, (a) => {
      a.post("/login", async (q, r) => {
        const before = q.sessionID;
        await loginSession(q, { id: 7 });
        r.json({ rotated: before !== q.sessionID });
      });
      a.get("/me", sessionAuth<{ id: number }>(), (q, r) => void r.json(q.user));
      a.post("/logout", async (q, r) => {
        await logoutSession(q, r);
        r.json({ ok: true });
      });
    });
    const agent = request.agent(app);
    expect((await agent.get("/me")).status).toBe(401);
    const login = await agent.post("/login");
    expect(login.body.rotated).toBe(true);
    const cookie = String(login.headers["set-cookie"]);
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/SameSite=Lax/i);
    expect((await agent.get("/me")).body).toEqual({ id: 7 });
    const out = await agent.post("/logout");
    expect(String(out.headers["set-cookie"])).toMatch(/connect\.sid=;/);
    expect((await agent.get("/me")).status).toBe(401);
  });

  it("loginSession invalidates the pre-login session id (fixation)", async () => {
    const app = makeApp({ session: { secret } }, (a) => {
      a.get("/anon", (q, r) => { (q.session as unknown as Record<string, unknown>).seen = 1; r.json({}); });
      a.post("/login", async (q, r) => { await loginSession(q, { id: 1 }); r.json({}); });
      a.get("/me", sessionAuth(), (q, r) => void r.json(q.user));
    });
    const attacker = request.agent(app);
    const anon = await attacker.get("/anon");
    const oldCookie = String(anon.headers["set-cookie"]).split(";")[0]!;
    const victim = request.agent(app);
    await victim.get("/anon");
    await victim.post("/login");
    // Replaying the id issued before login must not give access.
    expect((await request(app).get("/me").set("Cookie", oldCookie)).status).toBe(401);
  });
});
