import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import { createHealthRouter, getRequestId, requestId } from "../src";
import { makeApp } from "./helpers";

beforeEach(() => void vi.spyOn(console, "error").mockImplementation(() => undefined));
afterEach(() => vi.restoreAllMocks());

describe("requestId", () => {
  const app = (opts: Parameters<typeof requestId>[0], secondary = false) =>
    makeApp({ requestId: opts ?? true }, (a) => a.get("/x", (q, r) => void r.json({ id: getRequestId(q), local: r.locals.requestId })));

  it("generates a UUID and returns it in the response header", async () => {
    const res = await request(app({})).get("/x");
    expect(res.body.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(res.headers["x-request-id"]).toBe(res.body.id);
    expect(res.body.local).toBe(res.body.id);
  });

  it("ignores incoming ids unless trustIncoming is enabled", async () => {
    const res = await request(app({})).get("/x").set("X-Request-Id", "attacker-chosen");
    expect(res.body.id).not.toBe("attacker-chosen");
  });

  it("accepts a valid incoming id when trusted", async () => {
    const res = await request(app({ trustIncoming: true })).get("/x").set("X-Request-Id", "gateway-123.abc");
    expect(res.body.id).toBe("gateway-123.abc");
    expect(res.headers["x-request-id"]).toBe("gateway-123.abc");
  });

  it.each(["has space", "a".repeat(200), "bad\u00e9", "semi;colon", "<script>", "a,b"])("regenerates invalid incoming id %j", async (bad) => {
    const res = await request(app({ trustIncoming: true })).get("/x").set("X-Request-Id", bad);
    expect(res.body.id).not.toBe(bad);
    expect(res.body.id).toMatch(/^[0-9a-f-]{36}$/);
  });

  it("supports custom header, generator and validator", async () => {
    const res = await request(app({ header: "X-Correlation-Id", generate: () => "fixed-1", validate: (id) => id.startsWith("c-"), trustIncoming: true }))
      .get("/x").set("X-Correlation-Id", "nope");
    expect(res.headers["x-correlation-id"]).toBe("fixed-1");
  });

  it("is available to error responses and logging", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const a = makeApp({ requestId: true }, (x) => x.get("/boom", () => { throw new Error("x"); }), { includeRequestId: true, onUnexpectedError: (_e, r) => logged(getRequestId(r)) });
    const res = await request(a).get("/boom");
    expect(res.body.requestId).toBe(res.headers["x-request-id"]);
    expect(logged).toHaveBeenCalledWith(res.headers["x-request-id"]);
  });
});

describe("health checks", () => {
  it("liveness is always 200 and uncached", async () => {
    const res = await request(makeApp({}, (a) => a.use(createHealthRouter()))).get("/healthz");
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: "ok" });
    expect(res.headers["cache-control"]).toBe("no-store");
  });

  it("readiness is ok without checks", async () => {
    expect((await request(makeApp({}, (a) => a.use(createHealthRouter()))).get("/readyz")).status).toBe(200);
  });

  it("runs consumer-supplied dependency checks and reports 503 when one fails", async () => {
    let dbUp = true;
    const app = makeApp({}, (a) =>
      a.use(createHealthRouter({
        checks: { db: async () => { if (!dbUp) throw new Error("password=hunter2"); }, cache: () => true },
        exposeDetails: true,
      })),
    );
    const up = await request(app).get("/readyz");
    expect(up.body).toEqual({ status: "ok", checks: { db: "up", cache: "up" } });
    dbUp = false;
    const down = await request(app).get("/readyz");
    expect(down.status).toBe(503);
    expect(down.body.checks.db).toBe("down");
    expect(JSON.stringify(down.body)).not.toContain("hunter2");
  });

  it("treats `false` and timeouts as failures, and hides details by default", async () => {
    const app = makeApp({}, (a) => a.use(createHealthRouter({ timeoutMs: 20, checks: { slow: () => new Promise(() => undefined), no: () => false } })));
    const res = await request(app).get("/readyz");
    expect(res.status).toBe(503);
    expect(res.body).toEqual({ status: "unavailable" });
  });

  it("supports custom paths and a draining switch", async () => {
    let ready = true;
    const app = makeApp({}, (a) => a.use(createHealthRouter({ livenessPath: "/live", readinessPath: "/ready", isReady: () => ready })));
    expect((await request(app).get("/live")).status).toBe(200);
    ready = false;
    expect((await request(app).get("/ready")).status).toBe(503);
    expect((await request(app).get("/live")).status).toBe(200);
  });
});
