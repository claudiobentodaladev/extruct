import express, { Router } from "express";
import type { Express as ExpressApplication, RequestHandler } from "express";
import cors from "cors";
import type { CorsOptions } from "cors";
import helmet from "helmet";
import morgan from "morgan";
import cookieParser from "cookie-parser";
import type { CookieParseOptions } from "cookie-parser";
import hpp from "hpp";
import type { Options as HppOptions } from "hpp";
import session from "express-session";
import type { SessionOptions } from "express-session";
import compression from "compression";
import type { CompressionOptions } from "compression";
import type { OptionsJson, OptionsUrlencoded } from "body-parser";
import { createSanitizeRequest } from "../middlewares/sanitize-request";
import type { SanitizeRequestOptions } from "../middlewares/sanitize-request";
import { createRateLimiter } from "../middlewares/rate-limiter";
import type { RateLimiterOptions } from "../middlewares/rate-limiter";
import { requestId } from "../middlewares/request-id";
import type { RequestIdOptions } from "../middlewares/request-id";
import { autoAsyncify } from "./async";
import { hardenSessionOptions } from "./session-defaults";
import { configurePassport } from "../passport/setup";
import type { ConfigurePassportOptions } from "../passport/setup";

export type HelmetOptions = NonNullable<Parameters<typeof helmet>[0]>;
export type MorganFormat = string | Parameters<typeof morgan>[0];

/** Express's `trust proxy` setting. */
export type TrustProxySetting = boolean | number | string | string[] | ((ip: string, hopIndex: number) => boolean);

export interface CreateAppOptions {
  /**
   * CORS. **Default: not enabled** (same-origin only). Pass native `cors` options to enable it, e.g.
   * `{ origin: ["https://app.example.com"], credentials: true }`, or a callback for dynamic validation.
   * Reflecting every origin together with credentials is rejected at startup.
   */
  cors?: CorsOptions | false;

  /** Native Helmet options. Default is an API-oriented policy (see docs/security.md). `false` disables Helmet. */
  helmet?: HelmetOptions | false;

  json?: OptionsJson | false;
  urlencoded?: OptionsUrlencoded | false;
  /** Shorthand for the JSON and URL-encoded `limit`. Default `"100kb"`. Per-parser `limit` wins. */
  bodyLimit?: string | number;

  cookieParser?: { secret?: string | string[]; options?: CookieParseOptions } | false;

  /** `express-session` options. Safe cookie defaults are applied; see docs/security.md. */
  session?: SessionOptions | false;

  hpp?: HppOptions | false;
  compression?: CompressionOptions | false;

  /** Global limiter. Default: 100 requests / 15 minutes per client IP, in-memory. Pass `false` to disable. */
  rateLimit?: RateLimiterOptions | false;

  morgan?: MorganFormat | false;

  /**
   * Remove NoSQL-operator keys (`$...`, `__proto__`) from `body` and `query`. **Default: off.**
   * `true` uses the defaults of `createSanitizeRequest()`.
   */
  sanitize?: boolean | SanitizeRequestOptions;

  /**
   * Express `trust proxy`. **Default: not set (Express default: `false`)**, so `X-Forwarded-*` headers are
   * ignored. Set it deliberately when running behind a reverse proxy or load balancer.
   */
  trustProxy?: TrustProxySetting;

  /** Attach and echo a request id. `true` uses defaults (never trusts incoming ids). */
  requestId?: boolean | RequestIdOptions;

  isProduction?: boolean;

  passport?: ConfigurePassportOptions;
}

const DEFAULT_BODY_LIMIT = "100kb";

function assertSafeCors(options: CorsOptions): void {
  const reflectsAll = options.origin === true || options.origin === "*";
  if (options.credentials && reflectsAll) {
    throw new Error(
      "Unsafe CORS configuration: `credentials: true` combined with `origin: true` or `'*'` lets any website " +
        "make credentialed requests. Use an explicit origin allowlist or an origin callback.",
    );
  }
}

export function createApp(options: CreateAppOptions = {}): ExpressApplication {
  const isProduction = options.isProduction ?? process.env.NODE_ENV === "production";
  const app = express();

  if (options.trustProxy !== undefined) app.set("trust proxy", options.trustProxy);

  if (options.requestId) {
    app.use(requestId(options.requestId === true ? {} : options.requestId));
    morgan.token("id", (request) => (request as { requestId?: string }).requestId ?? "-");
  }

  if (options.morgan !== false) {
    app.use(morgan((options.morgan ?? (isProduction ? "combined" : "dev")) as Parameters<typeof morgan>[0]));
  }

  if (options.helmet !== false) {
    app.use(
      helmet(
        options.helmet ?? {
          // JSON API baseline: nothing in an API response should ever be rendered, framed or embedded.
          contentSecurityPolicy: {
            directives: {
              defaultSrc: ["'none'"],
              baseUri: ["'none'"],
              formAction: ["'none'"],
              frameAncestors: ["'none'"],
            },
          },
        },
      ),
    );
  }

  if (options.cors) {
    assertSafeCors(options.cors);
    app.use(cors(options.cors));
  }

  // Rate limiting runs before body parsing and session lookups so rejected clients cost almost nothing.
  if (options.rateLimit !== false) {
    app.use(createRateLimiter(options.rateLimit ?? {}));
  }

  const limit = options.bodyLimit ?? DEFAULT_BODY_LIMIT;
  if (options.json !== false) {
    app.use(express.json({ limit, ...options.json }));
  }
  if (options.urlencoded !== false) {
    app.use(express.urlencoded({ extended: true, limit, ...options.urlencoded }));
  }

  if (options.cookieParser) {
    app.use(cookieParser(options.cookieParser.secret, options.cookieParser.options));
  }

  if (options.session) {
    app.use(session(hardenSessionOptions(options.session, isProduction)));
  }

  if (options.compression !== false) {
    app.use(compression(options.compression));
  }

  if (options.sanitize) {
    app.use(createSanitizeRequest(options.sanitize === true ? {} : options.sanitize));
  }

  if (options.hpp !== false) {
    app.use(hpp(options.hpp || undefined));
  }

  if (options.passport) {
    configurePassport(app, options.passport);
  }

  return autoAsyncify(app);
}

export function createRouter(...args: Parameters<typeof Router>): Router {
  return autoAsyncify(Router(...args));
}

export type { RequestHandler };
