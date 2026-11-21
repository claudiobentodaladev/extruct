import type { SessionOptions } from "express-session";

const MIN_PRODUCTION_SECRET_LENGTH = 32;

/**
 * Applies safe defaults to `express-session` options and rejects unsafe ones.
 * Anything you set explicitly wins, except where it would be rejected below.
 */
export function hardenSessionOptions(options: SessionOptions, isProduction: boolean): SessionOptions {
  const secrets = Array.isArray(options.secret) ? options.secret : [options.secret];
  const valid = secrets.length > 0 && secrets.every((s) => typeof s === "string" && s.length > 0);
  if (!valid) {
    throw new Error("session.secret is required. Load it from the environment; never hard-code it.");
  }
  if (isProduction && secrets.some((s) => (s as string).length < MIN_PRODUCTION_SECRET_LENGTH)) {
    throw new Error(`session.secret must be at least ${MIN_PRODUCTION_SECRET_LENGTH} characters in production.`);
  }

  const cookie = {
    httpOnly: true,
    sameSite: "lax" as const,
    secure: isProduction,
    maxAge: 24 * 60 * 60 * 1000,
    ...options.cookie,
  };

  if (cookie.sameSite === "none" && cookie.secure !== true) {
    throw new Error('session.cookie: sameSite "none" requires secure: true (browsers reject it otherwise).');
  }

  if (isProduction && !options.store) {
    process.emitWarning(
      "express-session is using its default in-memory store, which leaks memory, loses sessions on restart " +
        "and is not shared between instances. Configure a production session store (session.store).",
      { code: "EXTRUCT_MEMORY_SESSION_STORE" },
    );
  }

  return { resave: false, saveUninitialized: false, ...options, cookie };
}
