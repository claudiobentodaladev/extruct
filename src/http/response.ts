import { Response } from "express";
import { HttpStatus } from "./http-status";

interface SendSuccessOptions<T> {
  status?: number;
  message: string;
  data?: T;
}

export function sendSuccess<T>(
  response: Response,
  { status = HttpStatus.OK, message, data }: SendSuccessOptions<T>,
) {
  return response.status(status).json({
    success: true,
    message,
    ...(data !== undefined ? { data } : {}),
  });
}
