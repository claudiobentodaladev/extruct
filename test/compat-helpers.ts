import type { NextFunction, Request, Response } from "express";
import { BadRequestError, createApp, createErrorHandler, getExpressMajor, notFoundHandler } from "../src";
import type { CreateAppOptions } from "../src";

export { getExpressMajor };

export function makeAppForCompat(options: CreateAppOptions = {}) {
  let count = 0;
  const app = createApp({ morgan: false, rateLimit: false, ...options });
  app.get("/boom", async () => {
    throw new BadRequestError("boom");
  });
  app.post("/echo", (req, res) => void res.json({ query: req.query, body: req.body }));
  app.use(notFoundHandler);
  const inner = createErrorHandler();
  const handler = function counting(error: Error, req: Request, res: Response, next: NextFunction) {
    count += 1;
    return inner(error, req, res, next);
  };
  app.use(handler);
  return { app, handled: () => count, handler };
}
