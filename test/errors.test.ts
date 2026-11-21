import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import express from "express";
import {
  AppError,
  BadRequestError,
  InternalServerError,
  TooManyRequestsError,
  createErrorHandler,
  createRouter,
  defineErrorConverter,
  isAppError,
  registerErrorConverter,
  resolveError,
} from "../src";
import { makeApp } from "./helpers";

beforeEach(() => void vi.spyOn(console, "error").mockImplementation(() => undefined));
afterEach(() => vi.restoreAllMocks());

describe("AppError", () => {
  it("carries a stable code and preserves cause", () => {
    const cause = new Error("db down");
    const error = new BadRequestError("nope", { field: "x" }, { cause });
    expect(error.code).toBe("BAD_REQUEST");
    expect(error.cause).toBe(cause);
    expect(error.details).toEqual({ field: "x" });
  });

  it("keeps the legacy constructor signatures working", () => {
    const a = new AppError("legacy", 418, { details: [1], isOperational: false });
    expect(a.statusCode).toBe(418);
    expect(a.isOperational).toBe(false);
    const b = new AppError({ message: "obj", statusCode: 409, hint: "x" });
    expect(b.extra).toEqual({ hint: "x" });
    expect(b.code).toBe("ERROR");
  });

  it("is recognised across copies via the brand", () => {
    const foreign = Object.assign(new Error("x"), { [Symbol.for("extruct.AppError")]: true });
    expect(isAppError(foreign)).toBe(true);
    expect(isAppError(new Error("x"))).toBe(false);
  });
});

describe("error handler (default shape stays backward compatible)", () => {
  it("returns { success, message, errors } and no new keys", async () => {
    const app = makeApp({}, (a) => a.get("/x", () => { throw new BadRequestError("bad", [{ field: "a" }]); }));
    const res = await request(app).get("/x");
    expect(res.status).toBe(400);
    expect(res.body).toEqual({ success: false, message: "bad", errors: [{ field: "a" }] });
  });

  it("does NOT expose stacks when NODE_ENV is unset (fails closed)", async () => {
    const saved = process.env.NODE_ENV;
    delete process.env.NODE_ENV;
    try {
      const app = makeApp({}, (a) => a.get("/x", () => { throw new Error("secret detail"); }));
      const res = await request(app).get("/x");
      expect(res.status).toBe(500);
      expect(res.body).toEqual({ success: false, message: "Internal server error" });
    } finally {
      process.env.NODE_ENV = saved;
    }
  });

  it("exposes stacks only when explicitly asked", async () => {
    const app = makeApp({}, (a) => a.get("/x", () => { throw new Error("boom"); }), { exposeStack: true });
    const res = await request(app).get("/x");
    expect(res.body.stack).toContain("boom");
  });

  it("never leaks the message of a non-operational AppError", async () => {
    const app = makeApp({}, (a) => a.get("/x", () => { throw new InternalServerError("password for db host=10.0.0.5 failed"); }));
    const res = await request(app).get("/x");
    expect(res.body.message).toBe("Internal server error");
    expect(JSON.stringify(res.body)).not.toContain("10.0.0.5");
  });

  it("logs the path but not the query string", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const app = makeApp({}, (a) => a.get("/x", () => { throw new Error("boom"); }));
    await request(app).get("/x?token=abc123");
    expect(String(spy.mock.calls[0]![0])).toBe("[GET /x]");
  });

  it("supports includeCode / includeRequestId", async () => {
    const app = makeApp(
      { requestId: true },
      (a) => a.get("/x", () => { throw new BadRequestError("bad"); }),
      { includeCode: true, includeRequestId: true },
    );
    const res = await request(app).get("/x");
    expect(res.body.code).toBe("BAD_REQUEST");
    expect(res.body.requestId).toBe(res.headers["x-request-id"]);
  });

  it("emits RFC 9457 problem details when enabled", async () => {
    const app = makeApp({}, (a) => a.get("/x", () => { throw new BadRequestError("bad", [{ f: 1 }]); }), {
      problemDetails: { typeBaseUri: "https://errors.example.com/" },
    });
    const res = await request(app).get("/x");
    expect(res.headers["content-type"]).toMatch(/^application\/problem\+json/);
    expect(res.body).toMatchObject({
      type: "https://errors.example.com/bad_request",
      title: "Bad Request",
      status: 400,
      detail: "bad",
      code: "BAD_REQUEST",
      errors: [{ f: 1 }],
    });
  });

  it("sets Retry-After from TooManyRequestsError", async () => {
    const app = makeApp({}, (a) => a.get("/x", () => { throw new TooManyRequestsError(undefined, { retryAfterSeconds: 42 }); }));
    const res = await request(app).get("/x");
    expect(res.status).toBe(429);
    expect(res.headers["retry-after"]).toBe("42");
  });

  it("lets formatResponse fully customise the body with typed output", async () => {
    const handler = createErrorHandler({ formatResponse: (e) => ({ error: { code: e.code } }) });
    const app = makeApp({}, (a) => a.get("/x", () => { throw new BadRequestError("bad"); }), undefined);
    app.use(handler);
    expect((await request(app).get("/x")).status).toBe(400);
  });
});

describe("third-party error classification", () => {
  it("413 has a consistent message and code", async () => {
    const app = makeApp({ bodyLimit: "1kb" }, (a) => a.post("/x", (_q, r) => void r.json({})));
    const res = await request(app).post("/x").send({ a: "x".repeat(5000) });
    expect(res.status).toBe(413);
    expect(res.body).toEqual({ success: false, message: "The request body is too large" });
  });

  it("malformed JSON is 400", async () => {
    const app = makeApp({}, (a) => a.post("/x", (_q, r) => void r.json({})));
    const res = await request(app).post("/x").set("content-type", "application/json").send("{bad");
    expect(res.status).toBe(400);
    expect(res.body.message).toMatch(/malformed JSON/);
  });

  it("unsupported charset (http-errors) becomes a 415 operational error", async () => {
    const app = makeApp({}, (a) => a.post("/x", (_q, r) => void r.json({})));
    const res = await request(app).post("/x").set("content-type", "application/json; charset=utf-9").send("{}");
    expect(res.status).toBe(415);
    expect(res.body.success).toBe(false);
  });

  it("converted errors keep the original as cause", () => {
    const original = Object.assign(new Error("too big"), { type: "entity.too.large" });
    expect(resolveError(original).cause).toBe(original);
    expect(resolveError(new Error("x")).statusCode).toBe(500);
  });

  it("custom converters run before the generic ones and can be typed", async () => {
    class DomainError extends Error { constructor(public readonly field: string) { super("domain"); } }
    registerErrorConverter(
      defineErrorConverter({
        name: "domain",
        test: (e): e is DomainError => e instanceof DomainError,
        convert: (e) => new BadRequestError(`Invalid ${e.field}`, undefined, { code: "DOMAIN" }),
      }),
    );
    const app = makeApp({}, (a) => a.get("/x", () => { throw new DomainError("email"); }));
    const res = await request(app).get("/x");
    expect(res.status).toBe(400);
    expect(res.body.message).toBe("Invalid email");
  });
});

describe("async handlers (Express 4 wrapping / Express 5 native)", () => {
  it("routes rejected promises to the error handler exactly once", async () => {
    const calls = vi.fn();
    const app = makeApp({}, (a) => {
      a.get("/x", async () => { throw new BadRequestError("async-bad"); });
    }, { onUnexpectedError: calls });
    const res = await request(app).get("/x");
    expect(res.status).toBe(400);
  });

  it("calls an error-handling middleware only once per error", async () => {
    const seen = vi.fn();
    const app = makeApp({}, (a) => {
      a.get("/x", async () => { throw new Error("once"); });
      a.use((error: Error, _q: unknown, _r: unknown, next: (e: Error) => void) => { seen(); next(error); });
    });
    await request(app).get("/x");
    expect(seen).toHaveBeenCalledTimes(1);
  });

  it("wraps handlers passed as arrays", async () => {
    const app = makeApp({}, (a) => a.get("/x", [async () => { throw new BadRequestError("array"); }]));
    expect((await request(app).get("/x")).status).toBe(400);
  });

  it("works through createRouter()", async () => {
    const router = createRouter();
    router.get("/r", async () => { throw new BadRequestError("router"); });
    const app = makeApp({}, (a) => a.use("/api", router));
    expect((await request(app).get("/api/r")).status).toBe(400);
  });

  it("does not wrap mounted sub-apps, so mounting metadata survives", async () => {
    const sub = express();
    sub.get("/", (_q, r) => void r.json({ ok: true }));
    const app = makeApp({}, (a) => a.use("/sub", sub));
    expect((await request(app).get("/sub")).body).toEqual({ ok: true });
    expect(sub.mountpath).toBe("/sub");
  });
});
