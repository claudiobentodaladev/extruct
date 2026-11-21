import { AppError, AppErrorExtras } from "./app-error";
import { HttpStatus } from "../http/http-status";

type Extras<T = unknown> = Omit<AppErrorExtras<T>, "details" | "isOperational">;

export class BadRequestError<TDetails = unknown> extends AppError<TDetails> {
  constructor(message = "The request could not be understood", details?: TDetails, extras: Extras = {}) {
    super(message, HttpStatus.BAD_REQUEST, { code: "BAD_REQUEST", ...extras, details });
  }
}

export class UnauthorizedError extends AppError {
  constructor(message = "Authentication is required", extras: Extras = {}) {
    super(message, HttpStatus.UNAUTHORIZED, { code: "UNAUTHORIZED", ...extras });
  }
}

export class ForbiddenError extends AppError {
  constructor(message = "You do not have permission to perform this action", extras: Extras = {}) {
    super(message, HttpStatus.FORBIDDEN, { code: "FORBIDDEN", ...extras });
  }
}

export class NotFoundError extends AppError {
  constructor(message = "Resource not found", extras: Extras = {}) {
    super(message, HttpStatus.NOT_FOUND, { code: "NOT_FOUND", ...extras });
  }
}

export class ConflictError extends AppError {
  constructor(message = "Resource already exists", extras: Extras = {}) {
    super(message, HttpStatus.CONFLICT, { code: "CONFLICT", ...extras });
  }
}

export class UnprocessableEntityError<TDetails = unknown> extends AppError<TDetails> {
  constructor(message = "The request payload is invalid", details?: TDetails, extras: Extras = {}) {
    super(message, HttpStatus.UNPROCESSABLE_ENTITY, { code: "UNPROCESSABLE_ENTITY", ...extras, details });
  }
}

export class PayloadTooLargeError extends AppError {
  constructor(message = "The request body is too large", extras: Extras = {}) {
    super(message, HttpStatus.PAYLOAD_TOO_LARGE, { code: "PAYLOAD_TOO_LARGE", ...extras });
  }
}

export class UnsupportedMediaTypeError extends AppError {
  constructor(message = "Unsupported media type", extras: Extras = {}) {
    super(message, HttpStatus.UNSUPPORTED_MEDIA_TYPE, { code: "UNSUPPORTED_MEDIA_TYPE", ...extras });
  }
}

export interface TooManyRequestsExtras extends Extras {
  /** Seconds the client should wait. Emitted as the `Retry-After` header by the error handler. */
  retryAfterSeconds?: number;
}

export class TooManyRequestsError extends AppError {
  /** Seconds until the client may retry, when known. */
  public readonly retryAfterSeconds?: number;

  constructor(message = "Too many requests, please try again later", extras: TooManyRequestsExtras = {}) {
    const { retryAfterSeconds, ...rest } = extras;
    super(message, HttpStatus.TOO_MANY_REQUESTS, { code: "TOO_MANY_REQUESTS", ...rest });
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

export class InternalServerError extends AppError {
  constructor(message = "Internal server error", extras: Extras = {}) {
    super(message, HttpStatus.INTERNAL_SERVER_ERROR, { code: "INTERNAL_SERVER_ERROR", ...extras, isOperational: false });
  }
}

export class ServiceUnavailableError extends AppError {
  constructor(message = "Service temporarily unavailable", extras: Extras = {}) {
    super(message, HttpStatus.SERVICE_UNAVAILABLE, { code: "SERVICE_UNAVAILABLE", ...extras });
  }
}
