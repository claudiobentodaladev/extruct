import type { NextFunction, Request, RequestHandler, Response } from "express";
import { BadRequestError } from "../errors/error-types";

export type SanitizeTarget = "body" | "query";

export interface SanitizeEvent {
  target: SanitizeTarget;
  /** Dotted path of the parent object, for example `"filter.nested"`. Contains key names only, never values. */
  path: string;
  key: string;
}

/**
 * Options for {@link createSanitizeRequest}.
 *
 * Threat model: this removes keys that MongoDB-style drivers interpret as query operators
 * (`$ne`, `$gt`, `$where`, ...) and keys that can pollute prototypes (`__proto__`).
 * It is a defence-in-depth layer for NoSQL operator injection. It is NOT protection against SQL injection,
 * XSS, command injection, SSRF or mass assignment - validate input with a schema and use parameterised queries.
 */
export interface SanitizeRequestOptions {
  /** Which request properties to sanitize. Default `["body", "query"]`. `params` is not supported (see docs). */
  targets?: readonly SanitizeTarget[];
  /** Remove keys starting with `$`. Default `true`. */
  removeDollarPrefixed?: boolean;
  /** Remove keys containing `.`. Default `false`: dotted keys such as `"file.txt"` are valid input. */
  removeDotted?: boolean;
  /** Maximum object nesting that is inspected before the request is rejected with 400. Default `32`. */
  maxDepth?: number;
  /** Observe removals (for metrics/logging). Key names only; never called with values. */
  onSanitize?: (event: SanitizeEvent, request: Request) => void;
}

const ALWAYS_REMOVED = new Set(["__proto__"]);

export function createSanitizeRequest(options: SanitizeRequestOptions = {}): RequestHandler {
  const targets = options.targets ?? (["body", "query"] as const);
  const removeDollar = options.removeDollarPrefixed ?? true;
  const removeDotted = options.removeDotted ?? false;
  const maxDepth = options.maxDepth ?? 32;

  const shouldRemove = (key: string): boolean =>
    ALWAYS_REMOVED.has(key) || (removeDollar && key.startsWith("$")) || (removeDotted && key.includes("."));

  return function sanitizeRequestMiddleware(request: Request, _response: Response, next: NextFunction): void {
    try {
      for (const target of targets) {
        const original: unknown = request[target];
        if (original === null || typeof original !== "object") continue;

        const report = (path: string, key: string) => options.onSanitize?.({ target, path, key }, request);

        const clean = sanitizeValue(original, "", 0, maxDepth, shouldRemove, report);
        if (clean === original) continue;

        // Assign a sanitized copy instead of mutating in place. `req.query` is a getter-only property
        // on Express 5, so in-place mutation silently does nothing there.
        Object.defineProperty(request, target, {
          value: clean,
          writable: true,
          configurable: true,
          enumerable: true,
        });
      }
      next();
    } catch (error) {
      next(error);
    }
  };
}

/** Returns the same reference when nothing had to be removed, otherwise a sanitized copy. */
function sanitizeValue(
  value: unknown,
  path: string,
  depth: number,
  maxDepth: number,
  shouldRemove: (key: string) => boolean,
  report: (path: string, key: string) => void,
): unknown {
  if (value === null || typeof value !== "object") return value;
  if (depth > maxDepth) throw new BadRequestError("The request is nested too deeply", undefined, { code: "NESTING_TOO_DEEP" });

  if (Array.isArray(value)) {
    let changed = false;
    const items = value.map((item) => {
      const next = sanitizeValue(item, path, depth + 1, maxDepth, shouldRemove, report);
      if (next !== item) changed = true;
      return next;
    });
    return changed ? items : value;
  }

  let changed = false;
  const result: Record<string, unknown> = {};
  for (const key of Object.keys(value)) {
    if (shouldRemove(key)) {
      report(path, key);
      changed = true;
      continue;
    }
    const child = (value as Record<string, unknown>)[key];
    const next = sanitizeValue(child, path ? `${path}.${key}` : key, depth + 1, maxDepth, shouldRemove, report);
    if (next !== child) changed = true;
    result[key] = next;
  }
  return changed ? result : value;
}

/**
 * @deprecated Legacy behaviour (removes `$`-prefixed AND dotted keys, silently). Prefer
 * `createSanitizeRequest()` and be explicit about what you remove. Kept for backward compatibility.
 */
export const sanitizeRequest: RequestHandler = createSanitizeRequest({ removeDotted: true });
