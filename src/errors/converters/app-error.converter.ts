import { isAppError } from "../app-error";
import type { ErrorConverter } from "./types";

export const appErrorConverter: ErrorConverter = {
  name: "app-error",
  test: (error) => isAppError(error),
  convert: (error) => error as never,
};
