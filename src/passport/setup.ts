import type { Express as ExpressApplication, Request, Response, Router } from "express";
import passport from "passport";
import type { Strategy } from "passport";
import { sendSuccess } from "../http/response";

export type DoneDeserialize = (error: unknown, user?: Express.User | false | null, id?: unknown) => void;
export type DoneSerializeUser = (error: unknown, id?: unknown) => void;

export interface ConfigurePassportOptions {
  strategies: Strategy[];
  serializeUser?: (
    user: Express.User,
    done: DoneSerializeUser,
  ) => void;
  deserializeUser?: (id: unknown, done: DoneDeserialize) => void;
  session?: boolean;
}

export function configurePassport(app: ExpressApplication, options: ConfigurePassportOptions): void {
  for (const strategy of options.strategies) {
    passport.use(strategy);
  }

  passport.serializeUser(options.serializeUser ?? ((user, done) => done(null, user)));
  passport.deserializeUser(options.deserializeUser ?? ((id, done) => done(null, id as Express.User)));

  app.use(passport.initialize());

  if (options.session !== false) {
    app.use(passport.session());
  }
}

export interface OAuthRouteOptions {
  provider: string;
  scope?: string | string[];
  successRedirect?: string;
  failureRedirect?: string;
  session?: boolean;
  onSuccess?: (request: Request, response: Response) => void;
}

export function mountOAuthRoutes(router: Router, options: OAuthRouteOptions): void {
  router.get(`/${options.provider}`, passport.authenticate(options.provider, { scope: options.scope }));

  router.get(
    `/${options.provider}/callback`,
    passport.authenticate(options.provider, {
      failureRedirect: options.failureRedirect,
      session: options.session !== false,
    } as Record<string, unknown>),
    (request, response) => {
      if (options.onSuccess) return options.onSuccess(request, response);
      if (options.successRedirect) return response.redirect(options.successRedirect);
      return sendSuccess(response, { message: "Authenticated", data: request.user });
    },
  );
}

export { passport };
export type { Strategy };
