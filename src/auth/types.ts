import type { Request, RequestHandler } from "express";
import { UnauthorizedError } from "../errors/error-types";

/**
 * A middleware that, on success, sets `request.user`. The optional `__user` member exists only at the
 * type level so the user type survives inference; it is never set at runtime.
 */
export type AuthMiddleware<TUser> = RequestHandler & { readonly __user?: TUser };

/** A request whose `user` has been populated by an authentication middleware. */
export type AuthenticatedRequest<TUser = Express.User> = Request & { user: TUser };

/** Reads `request.user` with your application's user type. */
export function getUser<TUser = Express.User>(request: Request): TUser | undefined {
  return request.user as TUser | undefined;
}

/** Like {@link getUser} but throws {@link UnauthorizedError} when nobody is authenticated. */
export function requireUser<TUser = Express.User>(request: Request): TUser {
  const user = getUser<TUser>(request);
  if (user === undefined || user === null) throw new UnauthorizedError("Authentication is required");
  return user;
}

/** Type guard for handlers mounted behind an authentication middleware. */
export function isAuthenticated<TUser = Express.User>(request: Request): request is AuthenticatedRequest<TUser> {
  return request.user !== undefined && request.user !== null;
}
