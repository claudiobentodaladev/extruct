import type { Request, RequestHandler } from "express";
import rateLimit, { ipKeyGenerator } from "express-rate-limit";
import type { Options, Store } from "express-rate-limit";
import { isAppError } from "../errors/app-error";
import { ServiceUnavailableError, TooManyRequestsError } from "../errors/error-types";

export type { Store as RateLimitStore } from "express-rate-limit";

/**
 * Behaviour when the rate-limit store (for example Redis) throws:
 * - `"fail-closed"` (default): respond `503` through the error pipeline. No request is served unlimited.
 * - `"fail-open"`: let the request through. Availability over protection; use deliberately.
 */
export type RateLimitStoreFailureMode = "fail-closed" | "fail-open";

/**
 * Native `express-rate-limit` options, with `windowMs`/`limit` optional (defaults: 15 min, 100 requests)
 * plus Extruct additions. `handler` and `message` are replaced by Extruct equivalents so that rate-limit
 * rejections flow through the error pipeline as {@link TooManyRequestsError}.
 */
export interface RateLimiterOptions
  extends Partial<Omit<Options, "message" | "statusCode" | "passOnStoreError" | "handler">> {
  /** Message for the 429 response. */
  message?: string;
  /** Custom 429 handler. Receives the native arguments. Call `next(error)` to use the error pipeline. */
  handler?: Options["handler"];
  /** What to do when the store fails. Default `"fail-closed"`. */
  onStoreError?: RateLimitStoreFailureMode;
}

export function createRateLimiter(options: RateLimiterOptions = {}): RequestHandler {
  const { message, handler, onStoreError = "fail-closed", ...native } = options;

  const limiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 100,
    standardHeaders: true,
    legacyHeaders: false,
    ...native,
    passOnStoreError: onStoreError === "fail-open",
    handler:
      handler ??
      ((request, _response, next, used) => {
        const info = (request as Request & Record<string, { resetTime?: Date } | undefined>)[
          used.requestPropertyName ?? "rateLimit"
        ];
        const seconds = info?.resetTime
          ? Math.max(1, Math.ceil((info.resetTime.getTime() - Date.now()) / 1000))
          : Math.ceil(used.windowMs / 1000);
        next(new TooManyRequestsError(message, { retryAfterSeconds: seconds }));
      }),
  });

  return function rateLimitMiddleware(request, response, next) {
    // The limiter's `next` is shared by (a) our limit-exceeded handler, which passes a TooManyRequestsError, and
    // (b) the limiter itself when the store or keyGenerator throws. AppErrors pass through untouched; anything
    // else is an infrastructure failure and becomes a 503 (the original is kept as `cause`, never sent).
    return limiter(request, response, (error?: unknown) => {
      if (!error) return next();
      if (isAppError(error)) return next(error);
      return next(
        new ServiceUnavailableError("Rate limiting is temporarily unavailable", {
          code: "RATE_LIMITER_UNAVAILABLE",
          cause: error,
        }),
      );
    });
  };
}

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;

/** Starting points for common endpoint classes. Tune them to your traffic. */
export const rateLimitPresets = {
  /** Whole-API ceiling per client. */
  global: { windowMs: 15 * MINUTE, limit: 100 },
  /** Unauthenticated, cacheable-ish endpoints. */
  public: { windowMs: MINUTE, limit: 60 },
  /** Any authentication endpoint (token refresh, OAuth start, ...). */
  auth: { windowMs: 15 * MINUTE, limit: 20 },
  /** Credential guessing: only failed attempts count. */
  login: { windowMs: 15 * MINUTE, limit: 5, skipSuccessfulRequests: true },
  /** Account creation. */
  register: { windowMs: HOUR, limit: 5 },
  /** Password recovery / email-triggering endpoints. */
  passwordReset: { windowMs: HOUR, limit: 3 },
  /** Destructive or expensive operations. */
  sensitive: { windowMs: HOUR, limit: 10 },
} as const satisfies Record<string, RateLimiterOptions>;

export type RateLimitPresetName = keyof typeof rateLimitPresets;

export function createRateLimiterPreset(name: RateLimitPresetName, overrides: RateLimiterOptions = {}): RequestHandler {
  return createRateLimiter({ ...rateLimitPresets[name], ...overrides });
}

/**
 * Builds a `keyGenerator` that limits per authenticated user and falls back to the (IPv6-subnet-aware) client IP.
 * Mount the limiter AFTER your authentication middleware so `request.user` is populated.
 */
export function userKeyGenerator<TUser = Express.User>(
  getId: (user: TUser, request: Request) => string | number | null | undefined,
  options: { prefix?: string } = {},
): (request: Request) => string {
  const prefix = options.prefix ?? "user";
  return (request) => {
    const user = request.user as TUser | undefined;
    const id = user === undefined ? undefined : getId(user, request);
    return id === undefined || id === null || id === "" ? `ip:${ipKeyGenerator(request.ip ?? "unknown")}` : `${prefix}:${id}`;
  };
}

/** The IP-based key generator used by default, exported for composition. */
export const ipBasedKey = (request: Request): string => ipKeyGenerator(request.ip ?? "unknown");
