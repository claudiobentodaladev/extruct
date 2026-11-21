import jwt from "jsonwebtoken";
import { UnauthorizedError } from "../error-types";
import type { ErrorConverter } from "./types";

const { JsonWebTokenError, NotBeforeError, TokenExpiredError } = jwt;

export const jwtConverter: ErrorConverter = {
  name: "jwt",
  test: (error) =>
    error instanceof TokenExpiredError || error instanceof NotBeforeError || error instanceof JsonWebTokenError,
  convert: (error) => {
    if (error instanceof TokenExpiredError)
      return new UnauthorizedError("Session expired, please sign in again", { code: "TOKEN_EXPIRED", cause: error });
    if (error instanceof NotBeforeError)
      return new UnauthorizedError("Token is not active yet", { code: "TOKEN_NOT_ACTIVE", cause: error });
    return new UnauthorizedError("Invalid authentication token", { code: "INVALID_TOKEN", cause: error });
  },
};
