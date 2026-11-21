import type { AppError } from "../app-error";
import type { ErrorConverter } from "./types";
import { appErrorConverter } from "./app-error.converter";
import { jwtConverter } from "./jwt.converter";
import { bodyParserSyntaxConverter } from "./body-parser-syntax.converter";
import { bodyParserPayloadTooLargeConverter } from "./body-parser-payload-too-large.converter";
import { httpErrorConverter } from "./http-error.converter";
import { fallbackConverter } from "./fallback.converter";

// Order of resolution: specific built-ins -> converters registered by the application -> generic built-ins.
const specific: ErrorConverter[] = [
  appErrorConverter,
  jwtConverter,
  bodyParserSyntaxConverter,
  bodyParserPayloadTooLargeConverter,
];
const custom: ErrorConverter[] = [];
const generic: ErrorConverter[] = [httpErrorConverter, fallbackConverter];

export function resolveError(error: Error): AppError {
  const converter = [...specific, ...custom, ...generic].find((candidate) => candidate.test(error))!;
  const converted = converter.convert(error);

  // Preserve the original error for logging without ever serialising it to the client.
  if (converted !== error && (converted as { cause?: unknown }).cause === undefined) {
    Object.defineProperty(converted, "cause", { value: error, configurable: true, writable: true });
  }
  return converted;
}

export function registerErrorConverter<TError extends Error = Error>(converter: ErrorConverter<TError>): void {
  custom.push(converter as unknown as ErrorConverter);
}
