import type { NextFunction, Request, RequestHandler, Response } from "express";
import { validationResult } from "express-validator";
import type { ValidationChain } from "express-validator";
import { BadRequestError } from "../errors/error-types";

export interface ValidationErrorDetail {
  field: string | undefined;
  message: string;
}

export function validate(...chains: ValidationChain[]): RequestHandler[] {
  return [
    ...chains,
    function checkValidationResult(request: Request, _response: Response, next: NextFunction) {
      const result = validationResult(request);

      if (result.isEmpty()) return next();

      const details: ValidationErrorDetail[] = result.array().map((error) => ({
        field: error.type === "field" ? error.path : undefined,
        message: error.msg,
      }));

      return next(new BadRequestError("The request payload is invalid", details, { code: "VALIDATION_FAILED" }));
    },
  ];
}

export const rejectUnknownFields = (...allowed: string[]): RequestHandler => (req, _res, next) => {
  const extra = Object.keys(req.body ?? {}).filter((key) => !allowed.includes(key));
  if (!extra.length) return next();
  
  next(new BadRequestError(
    "The request payload is invalid",
    extra.map((field) => ({ field, message: "Unknown field" })),
    { code: "VALIDATION_FAILED" },
  ));
};

export { body, param, query, header, cookie, checkSchema, matchedData, oneOf } from "express-validator";
export type { ValidationChain, Schema } from "express-validator";
