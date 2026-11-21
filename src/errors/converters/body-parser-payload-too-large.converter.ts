import { PayloadTooLargeError } from "../error-types";
import type { ErrorConverter } from "./types";

interface BodyParserLimitError extends Error {
  type?: string;
}

export const bodyParserPayloadTooLargeConverter: ErrorConverter = {
  name: "body-parser-payload-too-large",
  test: (error) => error instanceof Error && (error as BodyParserLimitError).type === "entity.too.large",
  // The raw body-parser message is not stable across versions; use a consistent one.
  convert: (error) => new PayloadTooLargeError(undefined, { cause: error }),
};
