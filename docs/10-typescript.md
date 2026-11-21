# 10. TypeScript

Declarations ship for both module systems (`.d.ts` for `require`, `.d.mts` for `import`) and for every subpath, and are verified from a packed tarball
under `moduleResolution` `bundler`, `node16` (CommonJS and ESM consumers) and `node10`, with `skipLibCheck: false`.

## Inference

```ts
const auth = jwtAuth({
  secret,
  resolveUser: async (payload: { sub: string }) => ({ id: payload.sub, admin: true }),   // TPayload and TUser inferred
});
authorize<{ id: string; admin: boolean }>({ check: (user) => user.admin });             // user is typed

jwtAuth<{ sub: string }>({ secret });             // no resolveUser: request.user is the payload
jwtAuth<Payload, User>({ secret, resolveUser });  // explicit; a resolver returning the wrong type is a compile error
```

`AuthMiddleware<TUser>` is `RequestHandler & { readonly __user?: TUser }` (the member only exists in the type) so `TUser` is not lost.

## Your own user and session types

Extruct does not augment `Express.User` or `express-session`'s `SessionData`; you do, once, with plain declaration merging
([example](./06-authentication.md#typing-your-user-once)). Where you would rather not merge globally, use the generic accessors:

```ts
getUser<AppUser>(req);        // AppUser | undefined
requireUser<AppUser>(req);    // AppUser, throws 401 otherwise
isAuthenticated<AppUser>(req) // type guard narrowing to AuthenticatedRequest<AppUser>
```

`AuthenticatedRequest<TUser>` is `Request & { user: TUser }`, so `user` is the intersection with your `Express.User`.
The only global augmentation Extruct adds is `Express.Request.requestId?: string` (set by `requestId()`).

## Errors

```ts
class AppError<TDetails = unknown> extends Error { code: string; statusCode: number; details?: TDetails; cause?: unknown; ... }
new BadRequestError("x", [{ field: "a", message: "m" }]).details;   // { field: string; message: string }[] | undefined
createErrorHandler({ formatResponse: (error) => ({ error: { code: error.code } }) });   // any object body
defineErrorConverter({ name, test: (e): e is MyError => ..., convert: (e /* MyError */) => ... });
```

## Configuration types

Option types are the native ones wherever Extruct passes options through: `CorsOptions`, Helmet's options, `SessionOptions`, and for rate limiting
`express-rate-limit`'s `Options` (`RateLimiterOptions` is `Partial<Options>` minus the fields Extruct owns, plus `message`, `handler`, `onStoreError`).
Multer's `Express.Multer.File` is `request.file`'s type; `UploadedFile` is an alias.

Exported: `CreateAppOptions`, `TrustProxySetting`, `HelmetOptions`, `RateLimiterOptions`, `RateLimitStore`, `RateLimitStoreFailureMode`,
`RequestIdOptions`, `SanitizeRequestOptions`, `ErrorHandlerOptions<TBody>`, `ErrorFormatContext`, `ProblemDetailsOptions`, `ErrorConverter<TError>`,
`AuthMiddleware<TUser>`, `AuthenticatedRequest<TUser>`, `JwtAuthOptions`, `AuthorizeOptions<TUser>`, `HealthOptions`, and per subpath
`UploadOptions`, `Uploader`, `UploadedFile`, `CsrfProtectionOptions`, `OpenApiDocument`, `DocsOptions`, ...

## What is tested

`test/types/*.test-d.ts` assert inferred types with `expectTypeOf` (including `@ts-expect-error` for misuse) and include a simulated consumer that
augments `SessionData` and `Express.User` on its own. `npm run test:package` compiles an external project against the packed package.

Not verified: compatibility of the declarations with `@types/express@5` (the suite compiles against `@types/express@4`), and TypeScript versions other than 5.9.

Next: [OpenAPI and interactive documentation](./11-openapi.md).
