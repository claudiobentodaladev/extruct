import { AppError } from "../app-error";
import type { ErrorConverter } from "./types";

interface HttpErrorLike extends Error {
  status?: unknown;
  statusCode?: unknown;
  expose?: unknown;
  type?: unknown;
}

const CODE_BY_STATUS: Record<number, string> = {
  400: "BAD_REQUEST",
  401: "UNAUTHORIZED",
  403: "FORBIDDEN",
  404: "NOT_FOUND",
  405: "METHOD_NOT_ALLOWED",
  406: "NOT_ACCEPTABLE",
  408: "REQUEST_TIMEOUT",
  409: "CONFLICT",
  411: "LENGTH_REQUIRED",
  413: "PAYLOAD_TOO_LARGE",
  415: "UNSUPPORTED_MEDIA_TYPE",
  416: "RANGE_NOT_SATISFIABLE",
  422: "UNPROCESSABLE_ENTITY",
  429: "TOO_MANY_REQUESTS",
};

function clientStatus(error: HttpErrorLike): number | undefined {
  const status = typeof error.status === "number" ? error.status : error.statusCode;
  return typeof status === "number" && Number.isInteger(status) && status >= 400 && status < 500 ? status : undefined;
}

/**
 * Handles `http-errors`-style errors raised by third-party middleware (body-parser charset/encoding
 * errors, aborted requests, ...). Only 4xx errors that opted in to being exposed (`expose !== false`)
 * keep their message; everything else falls through to the generic 500.
 */
export const httpErrorConverter: ErrorConverter = {
  name: "http-error",
  test: (error) => error instanceof Error && clientStatus(error as HttpErrorLike) !== undefined,
  convert: (error) => {
    const status = clientStatus(error as HttpErrorLike) as number;
    const expose = (error as HttpErrorLike).expose !== false;
    return new AppError({
      message: expose ? error.message : "The request could not be processed",
      statusCode: status,
      code: CODE_BY_STATUS[status] ?? "BAD_REQUEST",
      cause: error,
    });
  },
};
