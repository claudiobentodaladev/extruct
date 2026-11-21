import { BadRequestError } from "../error-types";
import type { ErrorConverter } from "./types";

interface BodyParserSyntaxError extends SyntaxError {
  type?: string;
}

export const bodyParserSyntaxConverter: ErrorConverter = {
  name: "body-parser-syntax",
  test: (error) => error instanceof SyntaxError && (error as BodyParserSyntaxError).type === "entity.parse.failed",
  convert: (error) =>
    new BadRequestError("The request body contains malformed JSON", undefined, {
      code: "MALFORMED_JSON",
      cause: error,
    }),
};
