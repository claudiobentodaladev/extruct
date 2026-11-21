import type { Express } from "express";
import { createApp, errorHandler, notFoundHandler, createErrorHandler } from "../src";
import type { CreateAppOptions, ErrorHandlerOptions } from "../src";

/** App with logging off and a high default rate limit so unrelated tests never hit it. */
export function makeApp(
  options: CreateAppOptions = {},
  setup?: (app: Express) => void,
  errorOptions?: ErrorHandlerOptions,
): Express {
  const app = createApp({ morgan: false, rateLimit: { limit: 10_000 }, ...options });
  setup?.(app);
  app.use(notFoundHandler);
  app.use(errorOptions ? createErrorHandler(errorOptions) : errorHandler);
  return app;
}

export const silenceConsole = () => {
  const { vi } = require("vitest") as typeof import("vitest");
  return vi.spyOn(console, "error").mockImplementation(() => undefined);
};
