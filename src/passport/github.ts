import * as passportGithub from "passport-github2";
import type { StrategyOptions, Profile } from "passport-github2";

const GitHubStrategy = passportGithub.Strategy;
type GitHubStrategyInstance = InstanceType<typeof GitHubStrategy>;

export interface GitHubAuthOptions<TUser> {
  clientID: string;
  clientSecret: string;
  callbackURL: string;
  scope?: string[];
  /** Protects the callback against login CSRF. Default `true` (requires `express-session`). */
  state?: boolean;
  handleUser: (accessToken: string, refreshToken: string, profile: Profile) => Promise<TUser>;
}

export function githubOAuthStrategy<TUser>(options: GitHubAuthOptions<TUser>): GitHubStrategyInstance {
  const { handleUser, ...strategyOptions } = options;

  return new GitHubStrategy(
    { ...strategyOptions, state: strategyOptions.state ?? true } as unknown as StrategyOptions,
    (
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
