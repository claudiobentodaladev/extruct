import type { NextFunction, Request, Response } from "express";
import { AppError } from "../errors/app-error";

export interface NotFoundHandlerOptions {
  statusCode?: number;
  message?: (request: Request) => string;
  handler?: (request: Request, response: Response) => void;
}

export function createNotFoundHandler(options: NotFoundHandlerOptions = {}) {
  return function notFoundHandler(request: Request, response: Response, next: NextFunction) {
    if (options.handler) {
      return options.handler(request, response);
    }

    // Path only: query strings can carry tokens and must not be echoed back.
    const message = options.message
      ? options.message(request)
      : `Route ${request.method} ${request.originalUrl.split("?")[0]} does not exist`;

    return next(new AppError({ message, statusCode: options.statusCode ?? 404, code: "ROUTE_NOT_FOUND" }));
  };
}

export const notFoundHandler = createNotFoundHandler();
