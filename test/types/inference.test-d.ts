import { describe, expectTypeOf, it } from "vitest";
import type { Express, Request, RequestHandler } from "express";
import type { CorsOptions } from "cors";
import type { Options as RateLimitOptions, Store } from "express-rate-limit";
import "./consumer-augmentation";
import type { AppUser } from "./consumer-augmentation";
import {
  AppError,
  BadRequestError,
  authorize,
  createApp,
  createErrorHandler,
  createRateLimiter,
  defineErrorConverter,
  getUser,
  jwtAuth,
  loginSession,
  registerErrorConverter,
  requireUser,
  sessionAuth,
  userKeyGenerator,
} from "../../src";
import type { AuthMiddleware, AuthenticatedRequest, CreateAppOptions, RateLimiterOptions } from "../../src";
import { createUpload } from "../../src/upload";
import type { UploadedFile, Uploader } from "../../src/upload";
import { createOpenApiSpec } from "../../src/openapi";
import type { OpenApiDocument } from "../../src/openapi";
import { createDocsRouter } from "../../src/docs";
import { createCsrfProtection } from "../../src/csrf";

declare const store: Store;

interface Payload { sub: string; role: "admin" | "member" }
interface User { id: string; isAdmin: boolean }

describe("authentication typing", () => {
  it("jwtAuth infers TPayload from the resolver parameter and TUser from its return type", () => {
    const mw = jwtAuth({ secret: "s", resolveUser: async (p: Payload): Promise<User> => ({ id: p.sub, isAdmin: p.role === "admin" }) });
    expectTypeOf(mw).toMatchTypeOf<AuthMiddleware<User>>();
    expectTypeOf(mw).toMatchTypeOf<RequestHandler>();
    expectTypeOf<NonNullable<typeof mw.__user>>().toEqualTypeOf<User>();
  });

  it("infers from a synchronous resolver and exposes the request", () => {
    const mw = jwtAuth({ secret: "s", resolveUser: (p: Payload, req) => { expectTypeOf(req).toEqualTypeOf<Request>(); return p.sub; } });
    expectTypeOf<NonNullable<typeof mw.__user>>().toEqualTypeOf<string>();
  });

  it("without resolveUser the user is the payload type", () => {
    const mw = jwtAuth<Payload>({ secret: "s" });
    expectTypeOf<NonNullable<typeof mw.__user>>().toEqualTypeOf<Payload>();
  });

  it("explicit <TPayload, TUser> works and callbacks are typed accordingly", () => {
    const mw = jwtAuth<Payload, User>({ secret: "s", resolveUser: (p) => { expectTypeOf(p).toEqualTypeOf<Payload>(); return { id: p.sub, isAdmin: true }; } });
    expectTypeOf<NonNullable<typeof mw.__user>>().toEqualTypeOf<User>();
  });

  it("a resolver whose return type disagrees with explicit TUser is rejected", () => {
    // @ts-expect-error resolveUser must return User
    jwtAuth<Payload, User>({ secret: "s", resolveUser: (p) => p.sub });
  });

  it("authorize<TUser> types its check callback; default carries role/roles", () => {
    authorize<User>({ check: (user, req) => { expectTypeOf(user).toEqualTypeOf<User>(); expectTypeOf(req).toEqualTypeOf<Request>(); return user.isAdmin; } });
    authorize({ roles: ["admin"], getRoles: (u: { perms: string[] }) => u.perms });
    // @ts-expect-error `nope` is not a property of User
    authorize<User>({ check: (user) => user.nope });
  });

  it("sessionAuth<TUser> and helpers carry the user type", () => {
    expectTypeOf<NonNullable<ReturnType<typeof sessionAuth<AppUser>>["__user"]>>().toEqualTypeOf<AppUser>();
    const req = {} as Request;
    expectTypeOf(getUser<User>(req)).toEqualTypeOf<User | undefined>();
    expectTypeOf(requireUser<User>(req)).toEqualTypeOf<User>();
    // `user` is intersected with the application's own `Express.User`, so it is assignable to both.
    expectTypeOf({} as AuthenticatedRequest<User>["user"]).toMatchTypeOf<User>();
    expectTypeOf({} as AuthenticatedRequest<User>["user"]).toMatchTypeOf<Express.User>();
  });

  it("loginSession accepts any user shape and consumers' own SessionData merges cleanly", () => {
    const req = {} as Request;
    expectTypeOf(loginSession(req, { id: "1", role: "admin" } satisfies AppUser)).toEqualTypeOf<Promise<void>>();
    expectTypeOf(req.session.user).toEqualTypeOf<AppUser | undefined>();
    expectTypeOf(req.session.cartId).toEqualTypeOf<string | undefined>();
    expectTypeOf(req.user).toEqualTypeOf<Express.User | undefined>();
    expectTypeOf<Express.User>().toMatchTypeOf<AppUser>();
  });

  it("request id augmentation is optional string", () => {
    expectTypeOf({} as Request).toHaveProperty("requestId").toEqualTypeOf<string | undefined>();
  });
});

describe("error typing", () => {
  it("AppError details are generic", () => {
    const e = new BadRequestError("x", [{ field: "a", message: "m" }]);
    expectTypeOf(e.details).toEqualTypeOf<{ field: string; message: string }[] | undefined>();
    expectTypeOf(new AppError<{ a: 1 }>("x", 400, { details: { a: 1 } }).details).toEqualTypeOf<{ a: 1 } | undefined>();
    expectTypeOf(e.code).toEqualTypeOf<string>();
    expectTypeOf(e.cause).toEqualTypeOf<unknown>();
  });

  it("defineErrorConverter narrows convert's argument from the type guard", () => {
    class DomainError extends Error { field = "f"; }
    defineErrorConverter({
      name: "d",
      test: (e): e is DomainError => e instanceof DomainError,
      convert: (e) => { expectTypeOf(e).toEqualTypeOf<DomainError>(); return new BadRequestError(e.field); },
    });
    registerErrorConverter({ name: "legacy", test: () => true, convert: (e) => new BadRequestError(e.message) });
  });

  it("createErrorHandler infers a typed custom body", () => {
    const handler = createErrorHandler({ formatResponse: (e) => ({ error: { code: e.code, status: e.statusCode } }) });
    expectTypeOf(handler).toBeFunction();
    // @ts-expect-error a body must be an object
    createErrorHandler({ formatResponse: () => "string" });
  });
});

describe("configuration typing", () => {
  it("createApp accepts native cors/helmet/session/trust-proxy values", () => {
    const cors: CorsOptions = { origin: (o, cb) => cb(null, o === "https://a.test"), credentials: true };
    const options = { cors, helmet: { contentSecurityPolicy: false }, trustProxy: "loopback", sanitize: { removeDotted: true }, requestId: { trustIncoming: false } } satisfies CreateAppOptions;
    expectTypeOf(createApp(options)).toEqualTypeOf<Express>();
    // @ts-expect-error unknown sanitize target
    createApp({ sanitize: { targets: ["params"] } });
  });

  it("rate limiter takes native express-rate-limit types and Extruct additions", () => {
    const options = { limit: 5, windowMs: 1000, store, standardHeaders: "draft-7", skip: (r: Request) => r.ip === "1", onStoreError: "fail-open", message: "m" } satisfies RateLimiterOptions;
    expectTypeOf(createRateLimiter(options)).toEqualTypeOf<RequestHandler>();
    expectTypeOf<NonNullable<RateLimiterOptions["store"]>>().toEqualTypeOf<NonNullable<RateLimitOptions["store"]>>();
    expectTypeOf(userKeyGenerator<User>((u) => u.id)).toBeFunction();
    // @ts-expect-error invalid failure mode
    createRateLimiter({ onStoreError: "ignore" });
  });
});

describe("optional integrations", () => {
  it("upload exposes Multer's native file type on request.file", () => {
    const upload = createUpload({ limits: { fileSize: 1 } });
    expectTypeOf(upload).toEqualTypeOf<Uploader>();
    expectTypeOf({} as Request).toHaveProperty("file").toEqualTypeOf<Express.Multer.File | undefined>();
    expectTypeOf<UploadedFile>().toEqualTypeOf<Express.Multer.File>();
    expectTypeOf(upload.single("f")).toEqualTypeOf<RequestHandler>();
  });

  it("openapi / docs / csrf are typed", () => {
    const spec = createOpenApiSpec({ info: { title: "t", version: "1" }, paths: {} });
    expectTypeOf(spec).toEqualTypeOf<OpenApiDocument>();
    expectTypeOf(spec.openapi).toEqualTypeOf<"3.1.0">();
    createDocsRouter({ spec });
    createCsrfProtection({ secret: ["a", "b"] });
    // @ts-expect-error secret is required
    createCsrfProtection({});
  });
});
