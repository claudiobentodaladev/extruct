import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import { buildApp } from "../examples/quickstart";

beforeEach(() => void vi.spyOn(console, "error").mockImplementation(() => undefined));
afterEach(() => vi.restoreAllMocks());

describe("examples/quickstart.ts (the code shown in docs/02-quick-start.md)", () => {
  const app = buildApp({ jwtSecret: "j".repeat(40) });

  it("logs in, then calls an authenticated route with the token", async () => {
    const login = await request(app).post("/auth/login").send({ email: "a@b.co", password: "demo" });
    expect(login.status).toBe(200);
    const token = login.body.data.token as string;
    const me = await request(app).get("/api/me").set("Authorization", `Bearer ${token}`);
    expect(me.body.data.sub).toBe("a@b.co");
  });

  it("validates input, rejects bad credentials and unauthenticated calls", async () => {
    expect((await request(app).post("/auth/login").send({ email: "nope" })).status).toBe(400);
    expect((await request(app).post("/auth/login").send({ email: "a@b.co", password: "x" })).status).toBe(400);
    expect((await request(app).get("/api/me")).status).toBe(401);
  });

  it("exposes health endpoints and request ids, and is not CORS-open", async () => {
    const health = await request(app).get("/healthz");
    expect(health.body).toEqual({ status: "ok" });
    expect(health.headers["x-request-id"]).toBeTruthy();
    expect((await request(app).get("/healthz").set("Origin", "https://evil.example")).headers["access-control-allow-origin"]).toBeUndefined();
  });

  it("rate limits repeated failed logins", async () => {
    const fresh = buildApp({ jwtSecret: "j".repeat(40) });
    let last = 0;
    for (let i = 0; i < 6; i++) last = (await request(fresh).post("/auth/login").send({ email: "a@b.co", password: "bad" })).status;
    expect(last).toBe(429);
  });
});
