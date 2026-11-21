import type { NextFunction, Request, RequestHandler, Response } from "express";
import { randomUUID } from "node:crypto";

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      /** Set by {@link requestId}. Use `getRequestId(request)` for a typed read. */
      requestId?: string;
    }
  }
}

export interface RequestIdOptions {
  /** Header used for both the incoming and the outgoing id. Default `"X-Request-Id"`. */
  header?: string;
  /**
   * Accept an incoming id when it passes `validate`. Default `false`: ids are always generated,
   * because an unauthenticated client must not be able to choose the identifier that appears in your logs.
   * Enable it only behind a gateway you control that sets the header itself.
   */
  trustIncoming?: boolean;
  /** Custom generator. Default `crypto.randomUUID`. */
  generate?: () => string;
  /** Validation for incoming ids. Default: 1-128 chars of `[A-Za-z0-9._:-]`, starting alphanumeric. */
  validate?: (id: string) => boolean;
  /** Echo the id in the response header. Default `true`. */
  setResponseHeader?: boolean;
}

const DEFAULT_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;

export function requestId(options: RequestIdOptions = {}): RequestHandler {
  const header = options.header ?? "X-Request-Id";
  const generate = options.generate ?? randomUUID;
  const validate = options.validate ?? ((id: string) => DEFAULT_ID_PATTERN.test(id));
  const echo = options.setResponseHeader ?? true;

  return function requestIdMiddleware(request: Request, response: Response, next: NextFunction) {
    let id: string | undefined;

    if (options.trustIncoming) {
      const incoming = request.get(header);
      if (incoming && validate(incoming)) id = incoming;
    }

    id ??= generate();
    request.requestId = id;
    response.locals.requestId = id;
    if (echo) response.setHeader(header, id);
    next();
  };
}

export function getRequestId(request: Request): string | undefined {
  return request.requestId;
}
