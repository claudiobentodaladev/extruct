import type { AppError } from "../app-error";

/**
 * Turns an arbitrary thrown value into an {@link AppError}.
 *
 * `TError` types the argument of `convert`. `test` is declared as returning `boolean`
 * for backward compatibility; use {@link defineErrorConverter} when you want `test` to
 * be a real type guard that is checked against `convert`.
 */
export interface ErrorConverter<TError extends Error = Error> {
  name: string;
  test(error: unknown): boolean;
  convert(error: TError): AppError;
}

/** Defines a converter whose `convert` argument is narrowed by `test`'s type guard. */
export function defineErrorConverter<TError extends Error>(converter: {
  name: string;
  test: (error: unknown) => error is TError;
  convert: (error: TError) => AppError;
}): ErrorConverter<TError> {
  return converter;
}
