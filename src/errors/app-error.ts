/**
 * Cross-bundle brand. Extruct ships several entry points (`/upload`, `/csrf`, ...) and
 * a consumer may end up with more than one copy of this module, so `instanceof AppError`
 * alone is not reliable. `Symbol.for` returns the same symbol in every copy.
 */
export const APP_ERROR_BRAND: unique symbol = Symbol.for("extruct.AppError") as never;

/** Options accepted by every error subclass (all optional). */
export interface AppErrorExtras<TDetails = unknown> {
  /** Stable, machine-readable error code (for example `"FILE_TOO_LARGE"`). */
  code?: string;
  /** Structured, client-safe details. Never put secrets or internal paths here. */
  details?: TDetails;
  /** Whether this is an expected error whose message is safe to show to clients. Defaults to `true`. */
  isOperational?: boolean;
  /** The underlying error. Preserved on `error.cause`, never sent to clients. */
  cause?: unknown;
}

export interface AppErrorOptions<TDetails = unknown> extends AppErrorExtras<TDetails> {
  message: string;
  statusCode: number;
  /** Additional keys are copied into `error.extra` and merged into the JSON body. */
  [key: string]: unknown;
}

export class AppError<TDetails = unknown> extends Error {
  public readonly statusCode: number;
  public readonly isOperational: boolean;
  public readonly details?: TDetails;
  /** Stable machine-readable code. Defaults to `"ERROR"` for bare `AppError`s. */
  public readonly code: string;
  public readonly extra: Record<string, unknown>;
  public readonly [APP_ERROR_BRAND] = true as const;

  constructor(options: AppErrorOptions<TDetails>);
  constructor(message: string, statusCode: number, options?: AppErrorExtras<TDetails>);
  constructor(
    messageOrOptions: string | AppErrorOptions<TDetails>,
    statusCode?: number,
    legacyOptions: AppErrorExtras<TDetails> = {},
  ) {
    const options: AppErrorOptions<TDetails> =
      typeof messageOrOptions === "string"
        ? { message: messageOrOptions, statusCode: statusCode as number, ...legacyOptions }
        : messageOrOptions;

    const { message, statusCode: resolvedStatusCode, isOperational, details, code, cause, ...extra } = options;

    super(message, cause === undefined ? undefined : { cause });

    this.name = new.target.name;
    this.statusCode = resolvedStatusCode;
    this.isOperational = isOperational ?? true;
    this.details = details;
    this.code = code ?? "ERROR";
    this.extra = extra;

    Object.setPrototypeOf(this, new.target.prototype);
    Error.captureStackTrace?.(this, new.target);
  }
}

/** True for any `AppError`, including instances created by another copy of this module. */
export function isAppError(error: unknown): error is AppError {
  return (
    error instanceof Error &&
    (error instanceof AppError || (error as { [APP_ERROR_BRAND]?: unknown })[APP_ERROR_BRAND] === true)
  );
}
