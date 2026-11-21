import type { Express } from "express";
import {
  BadRequestError,
  body,
  createApp,
  createHealthRouter,
  createRateLimiterPreset,
  createRouter,
  errorHandler,
  jwtAuth,
  notFoundHandler,
  sendSuccess,
  signToken,
  validate,
} from "../src";

export interface QuickstartOptions {
  jwtSecret: string;
}

/** The application from docs/02-quick-start.md, as a function so it can be tested and reused. */
export function buildApp({ jwtSecret }: QuickstartOptions): Express {
  const app = createApp({
    morgan: false,
    requestId: true,
    trustProxy: 1,
    cors: { origin: ["https://app.example.com"], credentials: true },
    bodyLimit: "100kb",
  });

  app.use(createHealthRouter({ checks: {} }));

  const auth = createRouter();
  auth.post(
    "/login",
    createRateLimiterPreset("login"),
    ...validate(body("email").isEmail(), body("password").isString().notEmpty()),
    async (req, res) => {
      const { email, password } = req.body as { email: string; password: string };
      if (password !== "demo") throw new BadRequestError("Invalid credentials");
      sendSuccess(res, { message: "Logged in", data: { token: signToken({ sub: email }, jwtSecret, { expiresIn: "15m" }) } });
    },
  );

  const api = createRouter();
  api.get("/me", jwtAuth({ secret: jwtSecret }), (req, res) => {
    sendSuccess(res, { message: "Current user", data: req.user });
  });

  app.use("/auth", auth);
  app.use("/api", api);
  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}
