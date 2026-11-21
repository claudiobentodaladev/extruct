import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import jwt from "jsonwebtoken";
import {
  authorize,
  getSafeRedirect,
  hashPassword,
  isAuthenticated,
  jwtAuth,
  requireUser,
  signToken,
  verifyPassword,
  verifyToken,
  getUser,
} from "../src";
import { makeApp } from "./helpers";

beforeEach(() => void vi.spyOn(console, "error").mockImplementation(() => undefined));
afterEach(() => vi.restoreAllMocks());

const secret = "k".repeat(40);

describe("passwords", () => {
  it("hashes with cost 12 by default and verifies", async () => {
    const hash = await hashPassword("correct horse");
    expect(hash).toMatch(/^\$2[aby]\$12\$/);
    expect(await verifyPassword("correct horse", hash)).toBe(true);
    expect(await verifyPassword("wrong", hash)).toBe(false);
  });

  it("verifies legacy cost-10 hashes", async () => {
    const legacy = await hashPassword("legacy", 10);
    expect(await verifyPassword("legacy", legacy)).toBe(true);
  });

  it("rejects weak or invalid cost factors", () => {
    expect(() => hashPassword("x", 4)).toThrow(RangeError);
    expect(() => hashPassword("x", 10.5)).toThrow(RangeError);
  });

  it("rejects passwords bcrypt would silently truncate (>72 bytes)", () => {
    expect(() => hashPassword("a".repeat(73), 10)).toThrow(/at most 72 bytes/);
    expect(() => hashPassword("é".repeat(37), 10)).toThrow(/72 bytes/); // 74 bytes
  });
});

describe("JWT defaults", () => {
  it("accepts HS256 and rejects other HMAC algorithms unless opted in", () => {
    const hs256 = signToken({ id: 1 }, secret);
    expect(verifyToken<{ id: number }>(hs256, secret).id).toBe(1);

    const hs512 = jwt.sign({ id: 1 }, secret, { algorithm: "HS512" });
    expect(() => verifyToken(hs512, secret)).toThrow(/invalid algorithm/);
    expect(verifyToken<{ id: number }>(hs512, secret, { algorithms: ["HS512"] }).id).toBe(1);
  });

  it("rejects alg=none tokens", () => {
    const none = `${Buffer.from('{"alg":"none","typ":"JWT"}').toString("base64url")}.${Buffer.from('{"id":1}').toString("base64url")}.`;
    expect(() => verifyToken(none, secret)).toThrow();
  });

  it("maps verification failures to 401 with stable codes and no internals", async () => {
    const app = makeApp({}, (a) => a.get("/me", jwtAuth({ secret }), (_q, r) => void r.json({})), { includeCode: true });
    const expired = jwt.sign({ id: 1 }, secret, { expiresIn: -10 });
    const res = await request(app).get("/me").set("Authorization", `Bearer ${expired}`);
    expect(res.status).toBe(401);
    expect(res.body.code).toBe("TOKEN_EXPIRED");
    const bad = await request(app).get("/me").set("Authorization", "Bearer abc.def.ghi");
    expect(bad.body.code).toBe("INVALID_TOKEN");
    expect((await request(app).get("/me")).status).toBe(401);
  });
});

describe("jwtAuth + authorize", () => {
  interface Payload { sub: string; role: "admin" | "member" }
  interface User { id: string; isAdmin: boolean }

  const app = makeApp({}, (a) => {
    a.get(
      "/admin",
      jwtAuth({ secret, resolveUser: async (p: Payload): Promise<User> => ({ id: p.sub, isAdmin: p.role === "admin" }) }),
      authorize<User>({ check: (user) => user.isAdmin }),
      (q, r) => void r.json({ user: requireUser<User>(q), same: getUser<User>(q) === q.user, authed: isAuthenticated(q) }),
    );
    a.get("/roles", jwtAuth<{ roles: string[] }>({ secret }), authorize({ roles: ["editor"] }), (_q, r) => void r.json({ ok: true }));
    a.get("/custom", jwtAuth<{ perms: string[] }>({ secret }), authorize<{ perms: string[] }>({ roles: ["write"], getRoles: (u) => u.perms }), (_q, r) => void r.json({ ok: true }));
  });

  it("resolves the user and runs a typed check", async () => {
    const token = signToken({ sub: "u1", role: "admin" }, secret);
    const res = await request(app).get("/admin").set("Authorization", `Bearer ${token}`);
    expect(res.body).toEqual({ user: { id: "u1", isAdmin: true }, same: true, authed: true });
    const member = signToken({ sub: "u2", role: "member" }, secret);
    expect((await request(app).get("/admin").set("Authorization", `Bearer ${member}`)).status).toBe(403);
  });

  it("checks roles from role/roles or a custom getRoles", async () => {
    const editor = signToken({ roles: ["editor"] }, secret);
    expect((await request(app).get("/roles").set("Authorization", `Bearer ${editor}`)).status).toBe(200);
    const viewer = signToken({ roles: ["viewer"] }, secret);
    expect((await request(app).get("/roles").set("Authorization", `Bearer ${viewer}`)).status).toBe(403);
    const writer = signToken({ perms: ["write"] }, secret);
    expect((await request(app).get("/custom").set("Authorization", `Bearer ${writer}`)).status).toBe(200);
  });

  it("requireUser throws a 401 when nobody is authenticated", async () => {
    const open = makeApp({}, (a) => a.get("/x", (q, r) => void r.json(requireUser(q))));
    expect((await request(open).get("/x")).status).toBe(401);
  });
});

describe("getSafeRedirect", () => {
  it.each([
    ["/dashboard", "/dashboard"],
    ["/a/b?x=1#y", "/a/b?x=1#y"],
    ["//evil.com", "/"],
    ["https://evil.com", "/"],
    ["/\\evil.com", "/"],
    ["javascript:alert(1)", "/"],
    ["/ok\r\nSet-Cookie: x=1", "/"],
    ["", "/"],
    [undefined, "/"],
    [42, "/"],
  ])("%j -> %j", (input, expected) => {
    expect(getSafeRedirect(input)).toBe(expected);
  });

  it("supports a custom fallback", () => expect(getSafeRedirect("//x", "/home")).toBe("/home"));
});
