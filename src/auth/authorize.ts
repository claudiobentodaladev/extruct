import type { NextFunction, Request, Response } from "express";
import { ForbiddenError, UnauthorizedError } from "../errors/error-types";

export interface RoleCarrier {
  role?: string;
  roles?: string[];
}

export interface AuthorizeOptions<TUser = RoleCarrier> {
  /** User must have at least one of these roles. */
  roles?: readonly string[];
  /** Extract roles from your user type. Default: reads `user.role` and `user.roles`. */
  getRoles?: (user: TUser) => readonly string[];
  /** Full custom check. Takes precedence over `roles`. */
  check?: (user: TUser, request: Request) => boolean | Promise<boolean>;
}

const defaultGetRoles = (user: unknown): string[] => {
  const { role, roles } = user as RoleCarrier;
  return [role, ...(roles ?? [])].filter((value): value is string => Boolean(value));
};

/** Authorization middleware. Mount after an authentication middleware that populates `request.user`. */
export function authorize<TUser = RoleCarrier>(options: AuthorizeOptions<TUser> = {}) {
  return async function authorizeMiddleware(request: Request, _response: Response, next: NextFunction) {
    try {
      const user = request.user as TUser | undefined;
      if (!user) return next(new UnauthorizedError("Authentication is required"));

      if (options.check) {
        return (await options.check(user, request)) ? next() : next(new ForbiddenError());
      }

      if (options.roles) {
        const userRoles = options.getRoles ? options.getRoles(user) : defaultGetRoles(user);
        return options.roles.some((role) => userRoles.includes(role)) ? next() : next(new ForbiddenError());
      }

      return next();
    } catch (error) {
      return next(error);
    }
  };
}
