import type { NextFunction, Request, Response } from "express";
import { STATUS_CODES } from "node:http";
import { resolveError } from "../errors/converters/registry";
import type { AppError } from "../errors/app-error";

export interface ProblemDetailsOptions {
  /** Base URI for the `type` member. The error `code` (lower-case) is appended. Default: `"about:blank"`. */
  typeBaseUri?: string;
}

export interface ErrorFormatContext {
  error: Error;
  request: Request;
  isProduction: boolean;
  /** The body Extruct would send without `formatResponse`. */
  defaultBody: Record<string, unknown>;
}

export interface ErrorHandlerOptions<TBody extends object = Record<string, unknown>> {
  /** Defaults to `NODE_ENV === "production"`. */
  isProduction?: boolean;
  /**
   * Include `error.stack` for unexpected errors. Defaults to `true` only when `isProduction` is explicitly
   * `false` or `NODE_ENV === "development"`. An unset `NODE_ENV` does NOT expose stacks.
   */
  exposeStack?: boolean;
  /** Add the stable machine-readable `code` to the body. Default `false` (keeps the legacy shape). */
  includeCode?: boolean;
  /** Add `requestId` to the body when the `requestId()` middleware ran. Default `false`. */
  includeRequestId?: boolean;
  /** Respond with RFC 9457 `application/problem+json` instead of the legacy shape. */
  problemDetails?: boolean | ProblemDetailsOptions;
  /** Called for non-operational errors instead of the default `console.error`. */
  onUnexpectedError?: (error: Error, request: Request) => void;
  /** Fully custom body. The status code and `Retry-After` header are still applied by Extruct. */
  formatResponse?: (resolved: AppError, context: ErrorFormatContext) => TBody;
}

const GENERIC_MESSAGE = "Internal server error";

export function createErrorHandler<TBody extends object = Record<string, unknown>>(
  options: ErrorHandlerOptions<TBody> = {},
) {
  const isProduction = options.isProduction ?? process.env.NODE_ENV === "production";
  const exposeStack =
    options.exposeStack ?? (options.isProduction === false || process.env.NODE_ENV === "development");

  return function errorHandler(error: Error, request: Request, response: Response, next: NextFunction) {
    const resolved = resolveError(error);

    if (!resolved.isOperational) {
      if (options.onUnexpectedError) {
        options.onUnexpectedError(error, request);
      } else {
        // `path` only: the query string may contain tokens or OAuth codes.
        console.error(`[${request.method} ${request.originalUrl.split("?")[0]}]`, error);
      }
    }

    if (response.headersSent) return next(error);

    // Messages, details and extra keys of non-operational errors are never sent to clients.
    const safe = resolved.isOperational;
    const message = safe ? resolved.message : GENERIC_MESSAGE;
    const requestId = request.requestId;

    const defaultBody: Record<string, unknown> = {
      success: false,
      message,
      ...(options.includeCode ? { code: resolved.code } : {}),
      ...(safe && resolved.details !== undefined ? { errors: resolved.details } : {}),
      ...(safe ? resolved.extra : {}),
      ...(options.includeRequestId && requestId ? { requestId } : {}),
      ...(exposeStack && !safe ? { stack: error.stack } : {}),
    };

    const retryAfter = (resolved as { retryAfterSeconds?: unknown }).retryAfterSeconds;
    if (typeof retryAfter === "number" && Number.isFinite(retryAfter) && retryAfter > 0) {
      response.setHeader("Retry-After", String(Math.ceil(retryAfter)));
    }

    if (options.formatResponse) {
      return response
        .status(resolved.statusCode)
        .json(options.formatResponse(resolved, { error, request, isProduction, defaultBody }));
    }

    if (options.problemDetails) {
      const baseUri = (typeof options.problemDetails === "object" && options.problemDetails.typeBaseUri) || undefined;
      const problem: Record<string, unknown> = {
        type: baseUri ? `${baseUri}${resolved.code.toLowerCase()}` : "about:blank",
        title: STATUS_CODES[resolved.statusCode] ?? "Error",
        status: resolved.statusCode,
        detail: message,
        code: resolved.code,
        ...(safe && resolved.details !== undefined ? { errors: resolved.details } : {}),
        ...(safe ? resolved.extra : {}),
        ...(requestId ? { requestId } : {}),
        ...(exposeStack && !safe ? { stack: error.stack } : {}),
      };
      return response.status(resolved.statusCode).type("application/problem+json").send(JSON.stringify(problem));
    }

    return response.status(resolved.statusCode).json(defaultBody);
  };
}

export const errorHandler = createErrorHandler();
