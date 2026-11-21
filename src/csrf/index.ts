/**
 * Optional CSRF protection (double-submit cookie, signed and bound to the session) built on `csrf-csrf`.
 * Install the peer dependency first: `npm install csrf-csrf`.
 *
 * Needed when browsers authenticate requests AUTOMATICALLY (session or auth cookies). Not needed for APIs that
 * only read credentials from an `Authorization` header you set explicitly (Bearer tokens).
 */
import { doubleCsrf } from "csrf-csrf";
import type { CookieOptions, NextFunction, Request, RequestHandler, Response } from "express";
import { ForbiddenError } from "../errors/error-types";

export interface CsrfProtectionOptions {
  /** HMAC secret(s) used to sign tokens. Load from the environment, at least 32 random characters. */
  secret: string | readonly string[] | ((request?: Request) => string | string[]);
  /**
   * Binds tokens to a session/user so a token stolen from one session is useless in another.
   * Default: `request.session.id` (requires `express-session`).
   */
  getSessionIdentifier?: (request: Request) => string;
  /** Default `"__Host-extruct.csrf"` in production, `"extruct.csrf"` otherwise (`__Host-` requires HTTPS). */
  cookieName?: string;
  /** Defaults: `{ httpOnly: true, sameSite: "lax", secure: isProduction, path: "/" }`. */
  cookieOptions?: Omit<CookieOptions, "signed">;
  /** Methods that are never checked. Default `["GET", "HEAD", "OPTIONS"]`. */
  ignoredMethods?: ("GET" | "HEAD" | "PATCH" | "PUT" | "POST" | "DELETE" | "CONNECT" | "OPTIONS" | "TRACE")[];
  /** Where to read the submitted token. Default: `X-CSRF-Token` header, then `body._csrf`. */
  getToken?: (request: Request) => string | null | undefined;
  /** Skip protection for specific requests (webhooks authenticated by signature, ...). */
  skip?: (request: Request) => boolean;
  /**
   * Skip requests that carry an `Authorization: Bearer ...` header. Safe because a cross-site attacker cannot
   * set that header without passing your CORS preflight. Default `false`. Only enable when the route does not
   * ALSO accept cookie authentication.
   */
  skipBearerRequests?: boolean;
  isProduction?: boolean;
}

export interface CsrfProtection {
  /** Mount on state-changing routes (or globally after `session`). Responds 403 `CSRF_TOKEN_INVALID` on failure. */
  protect: RequestHandler;
  /** `GET` handler responding `{ csrfToken }`. Mount it where your frontend can fetch a token. */
  tokenHandler: RequestHandler;
  /** Issues a token (and sets the cookie) for the current session. */
  generateToken: (request: Request, response: Response) => string;
  /** Validates without responding; useful for custom flows. */
  validateRequest: (request: Request) => boolean;
}

const SESSION_TOUCH_KEY = "__extructCsrf";

type WithSession = { session?: { id?: string } };

function defaultSessionId(request: Request): string {
  const id = ((request as unknown) as WithSession).session?.id;
  if (!id) {
    throw new Error(
      "CSRF protection needs express-session mounted before it, or a custom `getSessionIdentifier`.",
    );
  }
  return id;
}

export function createCsrfProtection(options: CsrfProtectionOptions): CsrfProtection {
  const isProduction = options.isProduction ?? process.env.NODE_ENV === "production";
  const getSecret = (request?: Request): string | string[] => {
    const { secret } = options;
    return typeof secret === "function" ? secret(request) : typeof secret === "string" ? secret : [...secret];
  };

  const utilities = doubleCsrf({
    getSecret,
    getSessionIdentifier: options.getSessionIdentifier ?? defaultSessionId,
    cookieName: options.cookieName ?? (isProduction ? "__Host-extruct.csrf" : "extruct.csrf"),
    cookieOptions: { httpOnly: true, sameSite: "lax", secure: isProduction, path: "/", ...options.cookieOptions },
    ...(options.ignoredMethods ? { ignoredMethods: options.ignoredMethods } : {}),
    getCsrfTokenFromRequest:
      options.getToken ??
      ((request) => {
        const header = request.headers["x-csrf-token"];
        if (typeof header === "string" && header) return header;
        const body = request.body as { _csrf?: unknown } | undefined;
        return typeof body?._csrf === "string" ? body._csrf : undefined;
      }),
    skipCsrfProtection: (request) =>
      Boolean(options.skip?.(request)) ||
      (options.skipBearerRequests === true && /^Bearer\s+\S+/i.test(request.headers.authorization ?? "")),
  });

  const generateToken = (request: Request, response: Response): string => {
    // With `saveUninitialized: false` an untouched session is never persisted and gets a new id next request,
    // which would invalidate the token. Marking it modified makes it persist.
    const session = ((request as unknown) as WithSession).session as Record<string, unknown> | undefined;
    if (session && session[SESSION_TOUCH_KEY] !== true) session[SESSION_TOUCH_KEY] = true;
    return utilities.generateCsrfToken(request, response);
  };

  const protect: RequestHandler = (request: Request, response: Response, next: NextFunction) => {
    utilities.doubleCsrfProtection(request, response, (error?: unknown) => {
      if (error === utilities.invalidCsrfTokenError || (error as { code?: unknown } | undefined)?.code === "EBADCSRFTOKEN") {
        return next(new ForbiddenError("Invalid or missing CSRF token", { code: "CSRF_TOKEN_INVALID", cause: error }));
      }
      return next(error);
    });
  };

  const tokenHandler: RequestHandler = (request, response) => {
    response.set("Cache-Control", "no-store").json({ csrfToken: generateToken(request, response) });
  };

  return { protect, tokenHandler, generateToken, validateRequest: utilities.validateRequest };
}
