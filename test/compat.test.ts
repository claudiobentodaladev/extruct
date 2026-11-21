import { describe, expect, it } from "vitest";
import express from "express";
import request from "supertest";
import { getExpressMajor, makeAppForCompat } from "./compat-helpers";

/** Independent of the library's own detection: Express 5 defines `req.query` as a getter on the prototype. */
const actualMajor = typeof Object.getOwnPropertyDescriptor(express.request, "query")?.get === "function" ? 5 : 4;

describe(`Express ${actualMajor} compatibility`, () => {
  it("library detection agrees with the installed Express", () => {
    expect(getExpressMajor()).toBe(actualMajor);
    if (process.env.EXPECT_EXPRESS_MAJOR) expect(actualMajor).toBe(Number(process.env.EXPECT_EXPRESS_MAJOR));
  });

  it("a rejected async handler produces exactly one error-handler invocation", async () => {
    const { app, handled } = makeAppForCompat();
    const res = await request(app).get("/boom");
    expect(res.status).toBe(400);
    expect(handled()).toBe(1);
  });

  it("hpp, sanitize and request parsing all work", async () => {
    const { app } = makeAppForCompat({ sanitize: true });
    const res = await request(app).post("/echo?a=1&a=2&$ne=1").send({ ok: 1, $where: "x", nested: { $gt: 1 } });
    expect(res.status).toBe(200);
    expect(res.body.query).toEqual({ a: "2" }); // hpp keeps the last value, $ne removed
    expect(res.body.body).toEqual({ ok: 1, nested: {} });
  });

  it("error-handling middleware keeps arity 4", () => {
    const { handler } = makeAppForCompat();
    expect(handler.length).toBe(4);
  });
});
