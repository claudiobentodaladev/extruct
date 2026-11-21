import type { CookieOptions, NextFunction, Request, Response } from "express";
import { UnauthorizedError } from "../errors/error-types";
import type { AuthMiddleware } from "./types";

/*
 * Extruct deliberately does NOT augment `express-session`'s `SessionData`: a library-owned `user` field
 * would conflict with your own declaration. Declare the shape of your session yourself:
 *
 *   declare module "express-session" {
 *     interface SessionData { user?: { id: string; role: string } }
 *   }
 */

export interface SessionKeyOptions {
  /** Property of `request.session` that holds the user. Default `"user"`. */
  key?: string;
}

function readSession(request: Request): Record<string, unknown> | undefined {
  return request.session as unknown as Record<string, unknown> | undefined;
}

/** Issues a new session id (defends against session fixation). Existing session data is discarded. */
export function regenerateSession(request: Request): Promise<void> {
  return new Promise((resolve, reject) => {
    if (!request.session) {
      return reject(new Error("regenerateSession() requires express-session to be mounted first."));
    }
    request.session.regenerate((error) => (error ? reject(error) : resolve()));
  });
}

/** Regenerates the session id, then stores `user` under `options.key` and saves. */
export async function loginSession<TUser>(
  request: Request,
  user: TUser,
  options: SessionKeyOptions = {},
): Promise<void> {
  if (!request.session) {
    throw new Error("loginSession() requires express-session to be mounted first.");
  }
  await regenerateSession(request);
  (readSession(request) as Record<string, unknown>)[options.key ?? "user"] = user;
  await new Promise<void>((resolve, reject) => {
    request.session.save((error) => (error ? reject(error) : resolve()));
  });
}

export interface LogoutSessionOptions {
  /** Cookie name to clear when a `response` is passed. Default `"connect.sid"`. */
  cookieName?: string;
  /** Must match the attributes the session cookie was set with (path, domain, secure, sameSite). */
  cookie?: CookieOptions;
}

/** Destroys the server-side session and, when `response` is given, clears the session cookie. */
export function logoutSession(
  request: Request,
  response?: Response,
  options: LogoutSessionOptions = {},
): Promise<void> {
  return new Promise((resolve, reject) => {
    const finish = () => {
      response?.clearCookie(options.cookieName ?? "connect.sid", options.cookie);
      resolve();
    };
    if (!request.session) return finish();
    request.session.destroy((error) => (error ? reject(error) : finish()));
  });
}

/**
 * Requires a user in the session and exposes it as `request.user`.
 * The session is trusted as-is; if users can be disabled or change roles, re-check them in your own middleware.
 */
export function sessionAuth<TUser = Express.User>(options: SessionKeyOptions = {}): AuthMiddleware<TUser> {
  const key = options.key ?? "user";

  return function sessionAuthMiddleware(request: Request, _response: Response, next: NextFunction) {
    const user = readSession(request)?.[key];
    if (!user) {
      return next(new UnauthorizedError("You must be signed in to access this resource"));
    }

    request.user = user as Express.User;
    next();
  };
}
