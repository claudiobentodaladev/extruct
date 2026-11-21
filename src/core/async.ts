import type { NextFunction, Request, RequestHandler, Response } from "express";
import { expressHandlesAsyncErrors } from "./express-version";

type AnyHandler = (...args: unknown[]) => unknown;

function isPromiseLike(value: unknown): value is Promise<unknown> {
  return !!value && typeof (value as { then?: unknown }).then === "function";
}

/** Routers and sub-apps expose `.handle`; they must be passed to Express untouched so mounting keeps working. */
function isMountable(fn: unknown): boolean {
  return typeof (fn as { handle?: unknown }).handle === "function";
}

function wrapHandler(handler: AnyHandler): AnyHandler {
  if (handler.length >= 4) {
    // Keep arity 4 so Express still recognises this as an error-handling middleware.
    return function wrappedErrorHandler(err: unknown, req: unknown, res: unknown, next: unknown) {
      try {
        const result = handler(err, req, res, next);
        if (isPromiseLike(result)) result.catch(next as NextFunction);
        return result;
      } catch (error) {
        return (next as NextFunction)(error as Error);
      }
    };
  }

  return function wrappedHandler(...args: unknown[]) {
    const next = args[args.length - 1] as NextFunction;
    try {
      const result = handler(...args);
      if (isPromiseLike(result)) result.catch(next);
      return result;
    } catch (error) {
      return next(error as Error);
    }
  };
}

function wrapArgument(arg: unknown): unknown {
  if (typeof arg === "function") return isMountable(arg) ? arg : wrapHandler(arg as AnyHandler);
  if (Array.isArray(arg)) return arg.map(wrapArgument);
  return arg;
}

const ROUTE_METHODS = ["get", "post", "put", "patch", "delete", "head", "options", "all"] as const;
const PATCHED_METHODS = [...ROUTE_METHODS, "use"] as const;

const AUTO_ASYNCIFIED = Symbol.for("extruct.autoAsyncified");

/**
 * Express 4: patches the given app/router INSTANCE (never a prototype) so rejected promises reach `next(err)`.
 * Express 5: returns the instance unchanged - Express already handles rejected promises, and wrapping would
 * make `next(err)` fire twice.
 */
export function autoAsyncify<T extends object>(instance: T): T {
  if (expressHandlesAsyncErrors()) return instance;

  const target = instance as T & { [AUTO_ASYNCIFIED]?: boolean };
  if (target[AUTO_ASYNCIFIED]) return instance;

  for (const method of PATCHED_METHODS) {
    const original = (target as Record<string, AnyHandler>)[method];
    if (typeof original !== "function") continue;

    (target as Record<string, AnyHandler>)[method] = function (this: unknown, ...args: unknown[]) {
      // `app.get("setting")` reads a setting; it is not a route registration.
      if (method === "get" && args.length <= 1) return original.apply(this, args);
      return original.apply(this, args.map(wrapArgument));
    };
  }

  target[AUTO_ASYNCIFIED] = true;
  return instance;
}

/** Wraps a single async handler. Works on both Express majors (on Express 5 it is a harmless, idempotent wrapper). */
export function asyncHandler(
  handler: (request: Request, response: Response, next: NextFunction) => Promise<unknown>,
): RequestHandler {
  if (expressHandlesAsyncErrors()) return handler as RequestHandler;
  return wrapHandler(handler as AnyHandler) as RequestHandler;
}
