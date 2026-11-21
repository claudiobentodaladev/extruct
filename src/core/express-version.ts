import express from "express";

/**
 * Detects the installed Express major version from the shape of its API, without `require("express/package.json")`
 * (which is unavailable in native ESM and blocked by some package `exports` maps).
 * Express 4 exposes `application.lazyrouter`; Express 5 removed it.
 */
export function getExpressMajor(): 4 | 5 {
  const application = (express as unknown as { application?: { lazyrouter?: unknown } }).application;
  return typeof application?.lazyrouter === "function" ? 4 : 5;
}

/** Express 5 forwards rejected promises from handlers to `next(err)` natively. */
export function expressHandlesAsyncErrors(): boolean {
  return getExpressMajor() >= 5;
}
