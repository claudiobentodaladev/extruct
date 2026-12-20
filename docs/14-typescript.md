# 14. TypeScript

Declarations ship for both module systems (`.d.ts` for `require`, `.d.mts` for `import`) and for every subpath
(`extruct`, `extruct/csrf`, `extruct/upload`), and are verified from a packed tarball under `moduleResolution` `bundler`, `node16`
(CommonJS and ESM consumers) and `node10`, with `skipLibCheck: false`.

## Recommended `tsconfig`

```jsonc
{
  "compilerOptions": {
    "target": "ES2022",
    "module": "NodeNext",            // or "ESNext" + "moduleResolution": "Bundler"
    "moduleResolution": "NodeNext",
    "strict": true,
    "esModuleInterop": true,
    "skipLibCheck": true,
    "types": ["node"]
  }
}
```

Install `@types/express` (and `@types/multer` if you use `extruct/upload`). Extruct's declarations are checked against
`@types/express@4`.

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
([example](./08-authentication.md#typing-your-user-once)). Where you would rather not merge globally, use the generic accessors:

```ts
getUser<AppUser>(req);        // AppUser | undefined
requireUser<AppUser>(req);    // AppUser, throws 401 otherwise
isAuthenticated<AppUser>(req) // type guard narrowing to AuthenticatedRequest<AppUser>
```

`AuthenticatedRequest<TUser>` is `Request & { user: TUser }`, so `user` is the intersection with your `Express.User`.
The only global augmentation Extruct adds is `Express.Request.requestId?: string` (set by `requestId()`).

## Typed request data

Validation does not change `req.body`'s static type. Type the validated result explicitly, preferably from `matchedData`:

```ts
interface CreateUserInput { email: string; age?: number }

router.post("/users", ...validate(body("email").isEmail(), body("age").optional().isInt().toInt()), async (req, res) => {
  const input = matchedData<CreateUserInput>(req);          // matchedData is generic: matchedData<T>(req)
  res.status(201).json(await createUser(input));
});
```

Share the type with the rules in one module so they stay together.

## Errors

```ts
class AppError<TDetails = unknown> extends Error { code: string; statusCode: number; details?: TDetails; cause?: unknown; ... }
new BadRequestError("x", [{ field: "a", message: "m" }]).details;   // { field: string; message: string }[] | undefined
createErrorHandler({ formatResponse: (error) => ({ error: { code: error.code } }) });   // any object body
defineErrorConverter({ name, test: (e): e is MyError => ..., convert: (e /* MyError */) => ... });
```

Details can be typed per error: `new UnprocessableEntityError<{ field: string }[]>(...)`. Upload errors use `UploadErrorDetails`.

## Configuration types

Option types are the native ones wherever Extruct passes options through: `CorsOptions`, Helmet's options, `SessionOptions`, and for
rate limiting `express-rate-limit`'s `Options` (`RateLimiterOptions` is `Partial<Options>` minus the fields Extruct owns, plus
`message`, `handler`, `onStoreError`). Multer's `Express.Multer.File` is `request.file`'s type; `UploadedFile` is an alias.

## Exported types

| Area | Types |
|---|---|
| App | `CreateAppOptions`, `TrustProxySetting`, `HelmetOptions`, `MorganFormat`, `RequestHandler`, `StartServerOptions`, `BootstrapOptions` |
| Errors | `AppErrorOptions<TDetails>`, `AppErrorExtras<TDetails>`, `TooManyRequestsExtras`, `ErrorConverter<TError>`, `ErrorHandlerOptions<TBody>`, `ErrorFormatContext`, `ProblemDetailsOptions`, `NotFoundHandlerOptions` |
| Validation | `ValidationErrorDetail`, `ValidationChain`, `Schema` |
| Request middleware | `RequestIdOptions`, `SanitizeRequestOptions`, `SanitizeEvent`, `SanitizeTarget` |
| Rate limiting | `RateLimiterOptions`, `RateLimitStore`, `RateLimitStoreFailureMode`, `RateLimitPresetName` |
| Health | `HealthOptions`, `HealthCheck`, `HealthResult` |
| Auth | `AuthMiddleware<TUser>`, `AuthenticatedRequest<TUser>`, `JwtAuthOptions`, `JwtAuthBaseOptions`, `AuthorizeOptions<TUser>`, `RoleCarrier`, `SessionKeyOptions`, `LogoutSessionOptions` |
| Passport | `ConfigurePassportOptions`, `LocalAuthOptions<TRecord, TUser>`, `LocalLoginOptions`, `OAuth2AuthOptions<TUser>`, `GoogleAuthOptions<TUser>`, `GitHubAuthOptions<TUser>`, `OAuthRouteOptions`, `Strategy` |
| Env | `LoadEnvOptions` |
| HTTP | `HttpStatusCode` |
| `extruct/csrf` | `CsrfProtectionOptions`, `CsrfProtection` |
| `extruct/upload` | `UploadOptions`, `UploadLimits`, `Uploader`, `UploadedFile`, `RequiredOption`, `DiskStorageOptions`, `UploadErrorDetails`, `Multer`, `StorageEngine` |

## JavaScript users

All behaviour is identical without types. Use `require("extruct")` or `import`, and ignore the generics.

## What is tested

`test/types/*.test-d.ts` assert inferred types with `expectTypeOf` (including `@ts-expect-error` for misuse) and include a simulated
consumer that augments `SessionData` and `Express.User` on its own. `npm run test:package` compiles an external project against the
packed package.

Not verified: compatibility of the declarations with `@types/express@5` (the suite compiles against `@types/express@4`), and
TypeScript versions other than 5.9.

Next: [Testing your app](./15-testing.md).
