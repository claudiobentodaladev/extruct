import * as passportGoogle from "passport-google-oauth20";
import type { StrategyOptionsWithRequest, Profile } from "passport-google-oauth20";

const GoogleStrategy = passportGoogle.Strategy;
type GoogleStrategyInstance = InstanceType<typeof GoogleStrategy>;

export interface GoogleAuthOptions<TUser> {
  clientID: string;
  clientSecret: string;
  callbackURL: string;
  scope?: string | string[];
  /** Protects the callback against login CSRF. Default `true` (requires `express-session`). */
  state?: boolean;
  handleUser: (accessToken: string, refreshToken: string, profile: Profile) => Promise<TUser>;
}

export function googleOAuthStrategy<TUser>(options: GoogleAuthOptions<TUser>): GoogleStrategyInstance {
  const { handleUser, ...strategyOptions } = options;

  return new GoogleStrategy(
    { ...strategyOptions, state: strategyOptions.state ?? true } as unknown as StrategyOptionsWithRequest,
    (
      _request: unknown,
      accessToken: string,
      refreshToken: string,
      profile: Profile,
      done: (error: unknown, user?: Express.User | false) => void,
    ) => {
      Promise.resolve(handleUser(accessToken, refreshToken, profile))
        .then((user) => done(null, user as Express.User))
        .catch(done);
    },
  );
}
