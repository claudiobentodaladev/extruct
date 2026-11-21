import OAuth2Strategy from "passport-oauth2";

export interface OAuth2AuthOptions<TUser>
  extends Omit<OAuth2Strategy._StrategyOptionsBase, "customHeaders"> {
  clientID: string;
  clientSecret: string;
  authorizationURL: string;
  tokenURL: string;
  callbackURL: string;
  /**
   * Protects the callback against login CSRF. Default `true`, which requires `express-session`.
   * Set `false` only if you provide your own `store`/state handling.
   */
  state?: boolean;
  handleUser: (accessToken: string, refreshToken: string, profile: unknown) => Promise<TUser>;
}

export function oauth2Strategy<TUser>(name: string, options: OAuth2AuthOptions<TUser>): OAuth2Strategy {
  const { handleUser, ...strategyOptions } = options;

  const strategy = new OAuth2Strategy(
    { ...strategyOptions, state: strategyOptions.state ?? true } as OAuth2Strategy._StrategyOptionsBase,
    (accessToken: string, refreshToken: string, profile: unknown, done: (error: unknown, user?: Express.User | false) => void) => {
      Promise.resolve(handleUser(accessToken, refreshToken, profile))
        .then((user) => done(null, user as Express.User))
        .catch(done);
    },
  );

  strategy.name = name;
  return strategy;
}
