import type { NextFunction, Request, Response } from "express";
import jwt from "jsonwebtoken";
import type { Algorithm, JwtPayload, Secret, SignOptions, VerifyOptions } from "jsonwebtoken";
import { UnauthorizedError } from "../errors/error-types";
import type { AuthMiddleware } from "./types";

/** Algorithms accepted for symmetric (string/Buffer) secrets unless `verifyOptions.algorithms` is set. */
export const DEFAULT_JWT_ALGORITHMS: readonly Algorithm[] = ["HS256"];

export function signToken(payload: string | object | Buffer, secret: Secret, options?: SignOptions): string {
  return jwt.sign(payload, secret, options);
}

/**
 * Verifies a JWT. For string/Buffer secrets only `HS256` is accepted by default; pass
 * `options.algorithms` explicitly to accept others. Pin algorithms for asymmetric keys too.
 */
export function verifyToken<T = JwtPayload>(token: string, secret: Secret, options?: VerifyOptions): T {
  const symmetric = typeof secret === "string" || Buffer.isBuffer(secret);
  const algorithms = options?.algorithms ?? (symmetric ? [...DEFAULT_JWT_ALGORITHMS] : undefined);
  return jwt.verify(token, secret, { ...options, ...(algorithms ? { algorithms } : {}) }) as T;
}

function defaultGetToken(request: Request): string | undefined {
  const header = request.headers.authorization;
  if (!header) return undefined;
  const [scheme, token] = header.split(" ");
  return scheme?.toLowerCase() === "bearer" ? token : undefined;
}

export interface JwtAuthBaseOptions {
  secret: Secret;
  /** Pass `algorithms` (and ideally `issuer`/`audience`) here. */
  verifyOptions?: VerifyOptions;
  getToken?: (request: Request) => string | undefined;
}

export interface JwtAuthOptions<TPayload = JwtPayload, TUser = TPayload> extends JwtAuthBaseOptions {
  /** Maps the verified payload (and request) to `request.user`. */
  resolveUser?: (payload: TPayload, request: Request) => Promise<TUser> | TUser;
}

/** Without `resolveUser`, `request.user` is the verified payload. */
export function jwtAuth<TPayload = JwtPayload>(
  options: JwtAuthBaseOptions & { resolveUser?: undefined },
): AuthMiddleware<TPayload>;
/** With `resolveUser`, `TUser` is inferred from its return type and `TPayload` from its first parameter. */
export function jwtAuth<TPayload, TUser>(
  options: JwtAuthBaseOptions & { resolveUser: (payload: TPayload, request: Request) => Promise<TUser> | TUser },
): AuthMiddleware<TUser>;
export function jwtAuth<TPayload, TUser>(options: JwtAuthOptions<TPayload, TUser>): AuthMiddleware<TUser> {
  const getToken = options.getToken ?? defaultGetToken;

  return function jwtAuthMiddleware(request: Request, _response: Response, next: NextFunction) {
    const token = getToken(request);

    if (!token) {
      return next(new UnauthorizedError("Missing authentication token"));
    }

    Promise.resolve()
      .then(async () => {
        const payload = verifyToken<TPayload>(token, options.secret, options.verifyOptions);
        const user = options.resolveUser ? await options.resolveUser(payload, request) : payload;
        request.user = user as Express.User;
        next();
      })
      .catch(next);
  };
}
