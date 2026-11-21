import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import type { ClientRateLimitInfo, Options, Store } from "express-rate-limit";
import {
  TooManyRequestsError,
  createApp,
  createRateLimiter,
  createRateLimiterPreset,
  rateLimitPresets,
  sessionAuth,
  userKeyGenerator,
} from "../src";
import { makeApp } from "./helpers";

beforeEach(() => void vi.spyOn(console, "error").mockImplementation(() => undefined));
afterEach(() => vi.restoreAllMocks());

/** A shared, external-store-like implementation (what rate-limit-redis would be) used by several app instances. */
class SharedTestStore implements Store {
  readonly counters = new Map<string, { hits: number; reset: Date }>();
  failing = false;
  windowMs = 60_000;
  prefix = "rl:";
  init(options: Options) { this.windowMs = options.windowMs; }
  private guard() { if (this.failing) throw new Error("ECONNREFUSED 10.1.2.3:6379"); }
  async increment(key: string): Promise<ClientRateLimitInfo> {
    this.guard();
    const now = Date.now();
    const current = this.counters.get(key);
    const entry = current && current.reset.getTime() > now ? current : { hits: 0, reset: new Date(now + this.windowMs) };
    entry.hits += 1;
    this.counters.set(key, entry);
    return { totalHits: entry.hits, resetTime: entry.reset };
  }
  async decrement(key: string) { const c = this.counters.get(key); if (c) c.hits -= 1; }
  async resetKey(key: string) { this.counters.delete(key); }
}

const route = (app: ReturnType<typeof createApp>) => app.get("/x", (_q, r) => void r.json({ ok: true }));

describe("createRateLimiter", () => {
  it("returns 429 through the error pipeline with Retry-After and standard headers", async () => {
    const app = makeApp({ rateLimit: { windowMs: 60_000, limit: 2 } }, route);
    await request(app).get("/x"); await request(app).get("/x");
    const res = await request(app).get("/x");
    expect(res.status).toBe(429);
    expect(res.body).toEqual({ success: false, message: "Too many requests, please try again later" });
    expect(Number(res.headers["retry-after"])).toBeGreaterThan(0);
    expect(Number(res.headers["retry-after"])).toBeLessThanOrEqual(60);
    expect(res.headers["ratelimit"] ?? res.headers["ratelimit-policy"]).toBeDefined();
    expect(res.headers["x-ratelimit-limit"]).toBeUndefined();
  });

  it("supports custom messages, legacy headers and skip rules", async () => {
    const app = makeApp(
      { rateLimit: { limit: 1, message: "Slow down", legacyHeaders: true, standardHeaders: false, skip: (r) => r.path === "/free" } },
      (a) => { route(a); a.get("/free", (_q, r) => void r.json({})); },
    );
    const first = await request(app).get("/x");
    expect(first.headers["x-ratelimit-limit"]).toBe("1");
    const blocked = await request(app).get("/x");
    expect(blocked.body.message).toBe("Slow down");
    expect((await request(app).get("/free")).status).toBe(200);
    expect((await request(app).get("/free")).status).toBe(200);
  });

  it("supports skipSuccessfulRequests / skipFailedRequests", async () => {
    const app = makeApp({ rateLimit: { limit: 2, skipSuccessfulRequests: true } }, (a) => {
      a.get("/ok", (_q, r) => void r.json({}));
      a.get("/fail", (_q, r) => void r.status(401).json({}));
    });
    for (let i = 0; i < 5; i++) expect((await request(app).get("/ok")).status).toBe(200);
    expect((await request(app).get("/fail")).status).toBe(401);
    expect((await request(app).get("/fail")).status).toBe(401);
    expect((await request(app).get("/fail")).status).toBe(429);
  });

  it("allows a fully custom handler", async () => {
    const app = makeApp({ rateLimit: { limit: 1, handler: (_q, r) => void r.status(429).json({ custom: true }) } }, route);
    await request(app).get("/x");
    expect((await request(app).get("/x")).body).toEqual({ custom: true });
  });

  it("counters are shared between instances that share a store", async () => {
    const store = new SharedTestStore();
    const make = () => makeApp({ rateLimit: { limit: 3, store } }, route);
    const a = make(), b = make();
    await request(a).get("/x"); await request(b).get("/x"); await request(a).get("/x");
    expect((await request(b).get("/x")).status).toBe(429);
    expect((await request(a).get("/x")).status).toBe(429);
  });

  it("in-memory stores are independent per instance (documented limitation)", async () => {
    const make = () => makeApp({ rateLimit: { limit: 1 } }, route);
    const a = make(), b = make();
    await request(a).get("/x");
    expect((await request(a).get("/x")).status).toBe(429);
    expect((await request(b).get("/x")).status).toBe(200);
  });

  it("fails CLOSED by default when the store is down (503, no stored detail leaked)", async () => {
    const store = new SharedTestStore();
    store.failing = true;
    const res = await request(makeApp({ rateLimit: { store } }, route)).get("/x");
    expect(res.status).toBe(503);
    expect(JSON.stringify(res.body)).not.toContain("ECONNREFUSED");
  });

  it("can fail OPEN deliberately", async () => {
    const store = new SharedTestStore();
    store.failing = true;
    const res = await request(makeApp({ rateLimit: { store, onStoreError: "fail-open" } }, route)).get("/x");
    expect(res.status).toBe(200);
  });

  it("recovers when the store comes back", async () => {
    const store = new SharedTestStore();
    const app = makeApp({ rateLimit: { store, limit: 1 } }, route);
    store.failing = true;
    expect((await request(app).get("/x")).status).toBe(503);
    store.failing = false;
    expect((await request(app).get("/x")).status).toBe(200);
    expect((await request(app).get("/x")).status).toBe(429);
  });

  it("is not bypassable by a spoofed X-Forwarded-For when no proxy is trusted", async () => {
    const app = makeApp({ rateLimit: { limit: 1 } }, route);
    await request(app).get("/x").set("X-Forwarded-For", "9.9.9.1");
    expect((await request(app).get("/x").set("X-Forwarded-For", "9.9.9.2")).status).toBe(429);
  });

  it("keys on the real client IP behind an explicitly trusted proxy", async () => {
    const app = makeApp({ trustProxy: 1, rateLimit: { limit: 1 } }, route);
    expect((await request(app).get("/x").set("X-Forwarded-For", "9.9.9.1")).status).toBe(200);
    expect((await request(app).get("/x").set("X-Forwarded-For", "9.9.9.2")).status).toBe(200);
    expect((await request(app).get("/x").set("X-Forwarded-For", "9.9.9.1")).status).toBe(429);
  });
});

describe("strategies per endpoint", () => {
  it("presets expose sensible, distinct limits", () => {
    expect(rateLimitPresets.login).toMatchObject({ limit: 5, skipSuccessfulRequests: true });
    expect(rateLimitPresets.passwordReset.limit).toBeLessThan(rateLimitPresets.auth.limit);
    expect(rateLimitPresets.sensitive.windowMs).toBe(3_600_000);
  });

  it("applies different limiters to different routes, with preset overrides", async () => {
    const app = makeApp({ rateLimit: false }, (a) => {
      a.post("/login", createRateLimiterPreset("login", { limit: 1 }), (_q, r) => void r.status(401).json({}));
      a.post("/register", createRateLimiterPreset("register", { limit: 2 }), (_q, r) => void r.json({}));
      a.get("/public", createRateLimiter({ limit: 100 }), (_q, r) => void r.json({}));
    });
    expect((await request(app).post("/login")).status).toBe(401);
    expect((await request(app).post("/login")).status).toBe(429);
    expect((await request(app).post("/register")).status).toBe(200);
    expect((await request(app).get("/public")).status).toBe(200);
  });

  it("limits per authenticated user, falling back to IP for anonymous callers", async () => {
    const app = makeApp({ rateLimit: false, session: { secret: "x".repeat(40) } }, (a) => {
      a.get("/as/:id", (q, r) => { (q.session as unknown as Record<string, unknown>).user = { id: q.params.id }; r.json({}); });
      a.get(
        "/limited",
        sessionAuth<{ id: string }>(),
        createRateLimiter({ limit: 1, keyGenerator: userKeyGenerator<{ id: string }>((u) => u.id) }),
        (_q, r) => void r.json({}),
      );
    });
    const alice = request.agent(app), bob = request.agent(app);
    await alice.get("/as/alice"); await bob.get("/as/bob");
    expect((await alice.get("/limited")).status).toBe(200);
    expect((await alice.get("/limited")).status).toBe(429);
    expect((await bob.get("/limited")).status).toBe(200);
  });

  it("TooManyRequestsError is the thing flowing through the pipeline", async () => {
    let seen: unknown;
    const app = createApp({ morgan: false, rateLimit: { limit: 1 } });
    route(app);
    app.use((e: Error, _q: unknown, _r: unknown, next: (e: Error) => void) => { seen = e; next(e); });
    app.use((_e: Error, _q: unknown, r: { status: (n: number) => { end: () => void } }) => r.status(429).end());
    await request(app).get("/x"); await request(app).get("/x");
    expect(seen).toBeInstanceOf(TooManyRequestsError);
  });
});
