import { InternalServerError } from "../error-types";
import type { ErrorConverter } from "./types";

export const fallbackConverter: ErrorConverter = {
  name: "fallback",
  test: () => true,
  convert: (error) => new InternalServerError(undefined, { cause: error }),
};
