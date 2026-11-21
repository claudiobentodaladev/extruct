import * as passportLocal from "passport-local";
import type { IStrategyOptions } from "passport-local";
import { NextFunction, Request, RequestHandler, Response } from "express";
import passport from "passport";
import { hashPassword, verifyPassword } from "../auth/password";
import { UnauthorizedError } from "../errors/error-types";
import { sendSuccess } from "../http/response";

const LocalStrategy = passportLocal.Strategy;
type LocalStrategyInstance = InstanceType<typeof LocalStrategy>;

export interface LocalAuthOptions<TRecord, TUser = TRecord> {
  usernameField?: string;
  passwordField?: string;
  findUser: (username: string) => Promise<TRecord | null | undefined>;
  getPasswordHash: (record: TRecord) => string;
  toPublicUser: (record: TRecord) => TUser;
}

// Compared against when the user does not exist so that response time does not reveal which accounts exist.
// Computed lazily at the default cost so it costs the same as a real hash created by `hashPassword()`.
let dummyHash: Promise<string> | undefined;
const getDummyHash = (): Promise<string> => (dummyHash ??= hashPassword("extruct-timing-equalisation"));

export function localStrategy<TRecord, TUser = TRecord>(
  options: LocalAuthOptions<TRecord, TUser>,
): LocalStrategyInstance {
  const strategyOptions: IStrategyOptions = {
    usernameField: options.usernameField ?? "email",
    passwordField: options.passwordField ?? "password",
  };

  return new LocalStrategy(strategyOptions, (username, password, done) => {
    Promise.resolve()
      .then(async () => {
        const record = await options.findUser(username);

        const hash = record ? options.getPasswordHash(record) : await getDummyHash();
        const isValid = await verifyPassword(password, hash);

        if (!record || !isValid)
          return done(null, false, { message: "Invalid credentials" });

        return done(null, options.toPublicUser(record) as Express.User);
      })
      .catch(done);
  });
}

export interface LocalLoginOptions {
  establishSession?: boolean;

  onSuccess?: (
    user: Express.User,
    request: Request,
    response: Response,
  ) => void | Promise<void>;
}

export function localLoginHandler(
  options: LocalLoginOptions = {},
): RequestHandler {
  const establishSession = options.establishSession !== false;

  return function localLoginMiddleware(
    request: Request,
    response: Response,
    next: NextFunction,
  ) {
    passport.authenticate(
      "local",
      { session: establishSession },
      (
        error: unknown,
        user: Express.User | false,
        info?: { message?: string },
      ) => {
        if (error) return next(error as Error);
        if (!user)
          return next(
            new UnauthorizedError(info?.message ?? "Invalid credentials"),
          );

        const finish = async () => {
          if (options.onSuccess)
            return options.onSuccess(user, request, response);
          return sendSuccess(response, { message: "Logged in", data: user });
        };

        if (!establishSession) {
          finish().catch(next);
          return;
        }

        request.logIn(user, { session: true }, (loginError: unknown) => {
          if (loginError) return next(loginError as Error);
          finish().catch(next);
        });
      },
    )(request, response, next);
  };
}
