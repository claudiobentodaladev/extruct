# 5. Validation

Extruct validates requests with [`express-validator`](https://express-validator.github.io/docs/), which ships as a real
dependency, and removes the step every project repeats: *check the result, format the errors, answer with a `400`*.

`validate(...chains)` returns an array of Express middleware: your validation chains, plus one final middleware that collects
the failures and forwards a single `BadRequestError` to the [error handler](./09-error-handling.md). Every validation failure in
your API therefore has the same status, the same `code` and the same body shape.

```ts
import { createRouter, validate, body, param } from "extruct";

const router = createRouter();

router.post(
  "/users",
  ...validate(
    body("email").isEmail().normalizeEmail(),
    body("password").isString().isLength({ min: 12, max: 72 }),
    body("age").optional().isInt({ min: 18 }).toInt(),
  ),
  createUser,
);

router.get("/users/:id", ...validate(param("id").isUUID()), getUser);
```

## Contents

- [How it works](#how-it-works)
- [Locations: body, query, param, header, cookie](#locations-body-query-param-header-cookie)
- [The error response](#the-error-response)
- [Custom messages](#custom-messages)
- [One error per field with `.bail()`](#one-error-per-field-with-bail)
- [Validators cookbook](#validators-cookbook)
- [Optional fields and defaults](#optional-fields-and-defaults)
- [Nested objects and arrays](#nested-objects-and-arrays)
- [Custom and async validators](#custom-and-async-validators)
- [Conditional validation](#conditional-validation)
- [Sanitizers and `matchedData`](#sanitizers-and-matcheddata)
- [Schemas with `checkSchema`](#schemas-with-checkschema)
- [Alternatives with `oneOf`](#alternatives-with-oneof)
- [Reusable rule sets](#reusable-rule-sets)
- [Rejecting unknown fields](#rejecting-unknown-fields)
- [Query strings and repeated parameters](#query-strings-and-repeated-parameters)
- [Validation together with uploads](#validation-together-with-uploads)
- [Changing the error shape](#changing-the-error-shape)
- [Using a schema library (Zod and friends)](#using-a-schema-library-zod-and-friends)
- [Testing validation](#testing-validation)
- [What validation does not do](#what-validation-does-not-do)
- [Exports](#exports)

## How it works

```
validate(a, b, c)  ->  [ a, b, c, checkValidationResult ]
```

1. Each chain you pass runs against `req` and records its failures on the request. **All** chains run; validation does not stop
   at the first failing field.
2. The last middleware reads the recorded failures. If there are none it calls `next()`.
3. Otherwise it calls `next(new BadRequestError("The request payload is invalid", details, { code: "VALIDATION_FAILED" }))`,
   where `details` is `[{ field, message }, ...]`. The error handler turns that into the `400` response.

Because the result is an array, Express accepts it directly. Both forms are equivalent:

```ts
router.post("/a", validate(body("x").isInt()), handler);        // array passed as one argument
router.post("/b", ...validate(body("x").isInt()), handler);     // spread
```

Sanitizers in a chain (`.trim()`, `.toInt()`, ...) run in order with the validators and modify the request; see
[Sanitizers and `matchedData`](#sanitizers-and-matcheddata).

## Locations: body, query, param, header, cookie

| Function | Reads | Notes |
|---|---|---|
| `body(field?)` | `req.body` | Needs a body parser (`createApp()` mounts JSON and URL-encoded parsers). `body()` with no field targets the whole body. |
| `query(field?)` | `req.query` | Values are strings (or arrays/objects with `qs` syntax). Repeated parameters are collapsed by `hpp`; see [below](#query-strings-and-repeated-parameters). |
| `param(field)` | `req.params` | Route parameters such as `/:id`. |
| `header(field)` | `req.headers` | Case-insensitive; error `field` is the name you passed (`x-api-key`). |
| `cookie(field)` | `req.cookies` | Requires `cookieParser` ([configuration](./04-configuration.md#cookieparser)). |

```ts
router.get(
  "/reports/:id",
  ...validate(
    param("id").isUUID(),
    query("from").optional().isISO8601(),
    query("to").optional().isISO8601(),
    header("x-api-version").optional().isIn(["1", "2"]),
  ),
  getReport,
);
```

`check()` (any location) and `validationResult()` are not re-exported; import them from `express-validator` if you need them
(add it to your own `dependencies` so strict package managers resolve it).

## The error response

On failure the client receives:

```http
HTTP/1.1 400 Bad Request
Content-Type: application/json; charset=utf-8

{
  "success": false,
  "message": "The request payload is invalid",
  "errors": [
    { "field": "email", "message": "Must be a valid email" },
    { "field": "password", "message": "Invalid value" },
    { "field": "address.city", "message": "Invalid value" },
    { "field": "items[0].qty", "message": "Invalid value" }
  ]
}
```

| Part | Value |
|---|---|
| Status | `400` |
| Message | `"The request payload is invalid"` |
| `code` (when `includeCode: true`) | `"VALIDATION_FAILED"` |
| `errors` | One `{ field, message }` per failed validator, in chain order |
| `message` per entry | Your `.withMessage()` text, otherwise express-validator's default `"Invalid value"` |

How `field` is written:

| Input | `field` |
|---|---|
| Top-level | `email` |
| Nested object | `address.city` |
| Array element | `items[0].qty`, `tags[1]` |
| Header / param / query / cookie | the name you passed to `header()` / `param()` / ... |
| Failure that has no field (for example `oneOf`) | **omitted** (`undefined` in `ValidationErrorDetail`, so the key is absent in JSON) |
| `body()` custom validator on the whole body | `""` (empty string) |

Clients should therefore treat `field` as optional.

With the [error handler options](./09-error-handling.md#options), the same failure can also carry `code` and `requestId`, or be
rendered as RFC 9457 Problem Details:

```http
{ "success": false, "message": "The request payload is invalid", "code": "VALIDATION_FAILED",
  "errors": [ { "field": "email", "message": "Invalid value" } ], "requestId": "9f0c2e6e-..." }
```

## Custom messages

```ts
body("email").isEmail().withMessage("Enter a valid email address")
body("age").isInt({ min: 18 }).withMessage("You must be at least 18")
body("name").notEmpty().withMessage("Name is required").isLength({ max: 80 }).withMessage("Name is too long")
```

`.withMessage()` applies to the validator immediately before it. To use one message for a whole chain, pass a message as the
second argument of `body()`: `body("email", "Invalid email").isEmail()`.

Messages are returned to clients verbatim. Do not put internal details in them, and translate them before returning if you
localise your API (for example, map your own error codes in a [custom `formatResponse`](#changing-the-error-shape)).

## One error per field with `.bail()`

By default every validator in a chain runs, so one bad value can produce several entries for the same field. For a missing
`password` with `isString()` and `isLength()`, the response has two `password` entries. Add `.bail()` to stop the chain at the
first failure:

```ts
body("password")
  .isString().withMessage("Password is required")
  .bail()                                                     // stop here if it is not a string
  .isLength({ min: 12, max: 72 }).withMessage("Use 12 to 72 characters"),
```

Verified behaviour for `{ "x": 5 }`:

| Chain | `errors` |
|---|---|
| `body("x").isString().isLength({ min: 3 })` (with messages `a`, `b`) | `[{x: a}, {x: b}]` |
| `body("x").isString().bail().isLength({ min: 3 })` | `[{x: "Invalid value"}]` |

Always put `.bail()` after a type check (`isString()`, `isArray()`, `isObject()`) so later validators never see a value of the
wrong type.

## Validators cookbook

All validators come from `express-validator` (which wraps `validator.js`). The ones used most often:

| Need | Chain |
|---|---|
| Required string | `body("name").isString().trim().notEmpty()` |
| Length | `body("bio").isLength({ min: 1, max: 500 })` |
| Email | `body("email").isEmail().normalizeEmail()` |
| UUID | `param("id").isUUID()` (versions: `isUUID(4)`) |
| Integer in range | `query("page").isInt({ min: 1, max: 1000 }).toInt()` |
| Float / decimal | `body("price").isFloat({ gt: 0 }).toFloat()` |
| Boolean-like | `body("active").isBoolean().toBoolean()` (accepts `true`, `false`, `1`, `0`; `{ loose: true }` also accepts `yes`/`no`) |
| Real JSON boolean | `body("active").custom((v) => typeof v === "boolean")` |
| One of a set | `body("role").isIn(["member", "admin"])` |
| ISO date | `body("startsAt").isISO8601({ strict: true }).toDate()` |
| URL | `body("website").isURL({ protocols: ["https"], require_protocol: true })` |
| Regex | `body("zip").matches(/^\d{5}$/)` |
| Array with size | `body("tags").isArray({ min: 1, max: 5 })` |
| Object | `body("address").isObject()` |
| Mongo id | `param("id").isMongoId()` |
| JWT-shaped string | `body("token").isJWT()` |
| Strong password | `body("password").isStrongPassword({ minLength: 12 })` |
| Phone | `body("phone").isMobilePhone("any")` |
| Not empty after trim | `body("title").trim().notEmpty()` |
| Equals another field | `body("confirm").custom((v, { req }) => v === req.body.password)` |

For passwords, always cap the length at 72 bytes (bcrypt's limit): `hashPassword` rejects longer inputs with a `422`
([Authentication](./08-authentication.md#passwords)); validating first gives a cleaner `400` instead.

## Optional fields and defaults

```ts
body("nickname").optional().isLength({ min: 3 })                  // skipped when undefined
body("nickname").optional({ values: "falsy" }).isLength({ min: 3 })   // also skipped for "", 0, null, false
body("nickname").optional({ values: "null" }).isLength({ min: 3 })    // skipped for undefined and null
query("page").default("1").isInt({ min: 1 }).toInt()              // missing value replaced by "1"
```

Verified: `optional({ values: "falsy" })` accepts `{ "nick": "" }` and rejects `{ "nick": "ab" }`; plain `.optional()` treats only
`undefined` as absent, so `""` is validated (and fails `isLength`).

## Nested objects and arrays

Use dot paths and wildcards:

```ts
...validate(
  body("address").isObject(),
  body("address.city").isString().notEmpty(),
  body("items").isArray({ min: 1 }),
  body("items.*.sku").isString().notEmpty(),
  body("items.*.qty").isInt({ min: 1 }).toInt(),
  body("tags.*").isString().trim().isLength({ min: 1, max: 20 }),
)
```

A failing element is reported with its index: `items[0].qty`, `tags[1]`. Validate the container (`isArray`, `isObject`) before
its children so a wrongly typed value produces one clear error.

## Custom and async validators

`.custom()` receives the value and a context (`{ req, location, path }`). A **synchronous** validator fails when it returns a falsy
value or throws; an **async** validator fails when its promise rejects (a promise that resolves counts as a pass, whatever it
resolves to, so signal failure by throwing). A thrown `Error`'s message becomes the entry's `message`.

```ts
body("passwordConfirmation")
  .custom((value, { req }) => value === req.body.password)
  .withMessage("Passwords do not match"),

body("email")
  .isEmail().bail()
  .custom(async (email) => {
    if (await users.existsByEmail(email)) throw new Error("Email already in use");   // message reaches the client
  }),
```

Verified: the second example answers `400` with `{ "field": "email", "message": "Email already in use" }`.

> Validators are for the *shape* of input. A uniqueness check done here is only advisory: two concurrent requests can both pass it.
> Enforce uniqueness with a database constraint, and translate the violation into a `409` with
> [`ConflictError`](./09-error-handling.md#third-party-errors).

## Conditional validation

```ts
body("companyName").if(body("accountType").equals("business")).notEmpty(),
body("address.zip").if(body("address").exists()).matches(/^\d{5}$/),
body("vat").if((value, { req }) => req.body.country === "DE").isString(),
```

## Sanitizers and `matchedData`

Sanitizers transform values in place: `trim`, `escape`, `normalizeEmail`, `toInt`, `toFloat`, `toBoolean`, `toDate`, `toArray`,
`customSanitizer`, ...

```ts
body("email").trim().isEmail().normalizeEmail()       // sanitize, then validate the sanitized value
body("age").isInt().toInt()                           // validate, then convert to a number
body("name").trim().escape()                          // "<b>Hi</b>" -> "&lt;b&gt;Hi&lt;&#x2F;b&gt;"
```

Order matters: a sanitizer affects every validator after it in the chain.

### Read validated input through `matchedData`

`matchedData(req)` returns **only** the fields your chains validated, with sanitizers applied. It is the recommended way to
read input because it:

- drops everything you did not validate (a built-in guard against mass assignment: `{ "role": "admin" }` never reaches your
  service layer unless you validated `role`),
- returns sanitized values on **both Express 4 and Express 5**.

```ts
router.post("/users", ...validate(body("email").isEmail().normalizeEmail(), body("age").optional().toInt()), (req, res) => {
  const { email, age } = matchedData(req);                  // { email, age? } and nothing else
  res.status(201).json(await createUser({ email, age }));
});
```

Verified with `{ email: "a@b.co", password: "...", extra: "ignored" }`: `req.body` still contains `extra`, while
`matchedData(req)` does not.

> **Express 5 and `req.query`.** On Express 5, `req.query` is read-only, so sanitizers that rewrite query values (`toInt`,
> `default`, ...) do **not** change `req.query`. Verified on Express 5: `GET /d?page=3` gives `req.query.page === "3"` but
> `matchedData(req).page === 3`. Use `matchedData(req)` for query values and your code runs identically on both majors.
> For `req.body` the sanitized values are written back on both majors (verified).

Useful options:

```ts
matchedData(req, { locations: ["query"] })             // only one location
matchedData(req, { includeOptionals: true })           // include optional fields that were absent (as undefined)
matchedData(req, { onlyValidData: false })             // include fields that failed (rarely wanted)
```

## Schemas with `checkSchema`

`checkSchema` expresses chains declaratively. It returns validation chains **but not the result check**, so wrap it in `validate`:

```ts
import { validate, checkSchema } from "extruct";

router.post(
  "/signup",
  ...validate(
    ...checkSchema({
      email: { in: ["body"], isEmail: { errorMessage: "Invalid email" }, normalizeEmail: true },
      name: { in: ["body"], trim: true, notEmpty: { errorMessage: "Required" } },
    }),
  ),
  signup,
);
```

> **Pitfall (verified).** `...checkSchema(schema)` *without* `validate(...)` validates but never rejects: the handler runs and
> `matchedData` is simply empty or partial. Always spread it inside `validate()`.

Verified failure output for `{ email: "x", name: " " }`: `errors: [{ field: "email", message: "Invalid email" }, { field: "name", message: "Required" }]`.

## Alternatives with `oneOf`

`oneOf([chainA, chainB])` passes when at least one alternative validates. Its failure has no single field:

```ts
...validate(oneOf([body("email").isEmail(), body("phone").isMobilePhone("any")], { message: "Provide an email or a phone number" }))
```

```json
{ "success": false, "message": "The request payload is invalid", "errors": [ { "message": "Provide an email or a phone number" } ] }
```

Without a custom `message` the text is `"Invalid value(s)"`. Pass a nested array to require *all* of a group:
`oneOf([[body("a").exists(), body("b").exists()], body("c").exists()])`.

## Reusable rule sets

Chains are plain objects, so build them once and share them:

```ts
// users/rules.ts
import { body, param, query, type ValidationChain } from "extruct";

export const idParam: ValidationChain = param("id").isUUID();

export const pagination: ValidationChain[] = [
  query("page").default("1").isInt({ min: 1 }).toInt(),
  query("pageSize").default("20").isInt({ min: 1, max: 100 }).toInt(),
];

export const createUserRules: ValidationChain[] = [
  body("email").trim().isEmail().withMessage("Must be a valid email").bail().normalizeEmail(),
  body("password").isString().bail().isLength({ min: 12, max: 72 }).withMessage("Must be 12-72 characters"),
  body("role").optional().isIn(["member", "admin"]).withMessage("Unknown role"),
  body("birthDate").optional().isISO8601({ strict: true }).toDate(),
  body("tags").optional().isArray({ max: 5 }),
  body("tags.*").isString().trim().isLength({ min: 1, max: 20 }),
  body("passwordConfirmation").custom((v, { req }) => v === req.body.password).withMessage("Passwords do not match"),
];

// users/routes.ts
router.get("/", ...validate(...pagination), listUsers);
router.get("/:id", ...validate(idParam), getUser);
router.post("/", ...validate(...createUserRules), createUser);
```

Verified: `birthDate` arrives in `matchedData` as a `Date` (serialised to an ISO string in JSON), `tags` are trimmed, and
`email` is lower-cased by `normalizeEmail()`.

## Rejecting unknown fields

By default unknown body fields are ignored (not rejected), and `matchedData` already filters them out. If your API contract is
strict, reject them explicitly with a small middleware before the chains:

```ts
import { BadRequestError, type RequestHandler } from "extruct";

export const rejectUnknownFields = (...allowed: string[]): RequestHandler => (req, _res, next) => {
  const extra = Object.keys(req.body ?? {}).filter((key) => !allowed.includes(key));
  if (!extra.length) return next();
  next(new BadRequestError(
    "The request payload is invalid",
    extra.map((field) => ({ field, message: "Unknown field" })),
    { code: "VALIDATION_FAILED" },                       // same shape as validate()
  ));
};

router.post("/users", rejectUnknownFields("email", "password"), ...validate(/* ... */), createUser);
```

Verified output for `{ name, admin: true, x: 1 }`: `errors: [{ field: "admin", message: "Unknown field" }, { field: "x", message: "Unknown field" }]`.
Prefer this over `body().custom(...)` on the whole body: a root-level custom validator adds a `""` key to `matchedData`.

## Query strings and repeated parameters

`createApp()` mounts `hpp`, which keeps only the **last** value of a repeated query parameter, so `?tags=a&tags=b` arrives as
`tags = "b"` and an array validator never sees both values. Allow arrays for specific parameters through the `hpp` whitelist:

```ts
const app = createApp({ hpp: { whitelist: ["tags"] } });

router.get("/search", ...validate(
  query("tags").optional().toArray(),            // "a" -> ["a"]; ["a","b"] stays an array
  query("tags.*").isString(),
), search);
```

Verified: with the whitelist, `?tags=a&tags=b` gives `matchedData(req).tags` of `["a", "b"]` and `?tags=a` gives `["a"]`.

Also remember that query values are always strings until you convert them (`toInt()`, `toBoolean()`, ...), and that the
[request sanitizer](./06-security.md#request-sanitization), when enabled, runs *before* validation.

## Validation together with uploads

Multipart bodies are parsed by the upload middleware, so it must run **before** the validators that read `req.body`:

```ts
import { createUpload } from "extruct/upload";
const avatars = createUpload({ limits: { fileSize: 2 * 1024 * 1024 } });

router.post(
  "/profile",
  avatars.single("avatar"),                        // 1. parse multipart -> req.file, req.body
  ...validate(body("displayName").trim().notEmpty()),   // 2. validate the text fields
  saveProfile,
);
```

File *content* rules (type, size, signature) belong to the upload options, not to `express-validator`
([File uploads](./11-file-uploads.md)).

## Changing the error shape

Because validation failures are ordinary `BadRequestError`s, every error-handler option applies.

```ts
// Your own envelope for every error, validation included
app.use(createErrorHandler({
  formatResponse: (error, { defaultBody }) => ({
    ok: false,
    error: { code: error.code, message: defaultBody.message, fields: defaultBody.errors },
  }),
}));

// Problem Details (RFC 9457): validation entries appear as the `errors` extension member
app.use(createErrorHandler({ problemDetails: { typeBaseUri: "https://errors.example.com/" } }));
```

To localise messages, produce stable text in `withMessage()` (for example a message key such as `"validation.email.invalid"`) and
translate it in `formatResponse`.

## Using a schema library (Zod and friends)

`express-validator` is not the only option. Any library works as long as it ends by passing a `BadRequestError` with the same
`details` shape and `code`. A Zod adapter:

```ts
import { z } from "zod";                                       // npm install zod
import { BadRequestError, type RequestHandler } from "extruct";

export const zodBody = (schema: z.ZodTypeAny): RequestHandler => (req, _res, next) => {
  const parsed = schema.safeParse(req.body);
  if (parsed.success) {
    req.body = parsed.data;                                    // coerced, defaulted, unknown keys stripped (per schema)
    return next();
  }
  const details = parsed.error.issues.map((issue) => ({ field: issue.path.join("."), message: issue.message }));
  next(new BadRequestError("The request payload is invalid", details, { code: "VALIDATION_FAILED" }));
};

router.post("/people", zodBody(z.object({ name: z.string().min(2), age: z.coerce.number().int().min(18) })), createPerson);
```

Verified with Zod 4: invalid input answers `400` with `errors: [{ field: "name", message: "Too small: ..." }, { field: "age", ... }]`
and valid input reaches the handler with `age` coerced to a number. Message text comes from the schema library, so set your own
messages if you need stable wording. Extruct does not depend on Zod; this is a pattern, not a feature.

## Testing validation

```ts
import request from "supertest";
import { buildApp } from "./app";

it("rejects an invalid payload with field errors", async () => {
  const res = await request(buildApp()).post("/users").send({ email: "nope" });

  expect(res.status).toBe(400);
  expect(res.body).toMatchObject({ success: false, message: "The request payload is invalid" });
  expect(res.body.errors).toContainEqual({ field: "email", message: "Must be a valid email" });
});
```

More in [Testing](./15-testing.md).

## What validation does not do

- **It does not make input safe for every sink.** Validation checks shape; it does not parameterise your SQL, encode your HTML
  output or prevent SSRF. `escape()` encodes HTML characters once at input time and is not a replacement for output encoding in
  the right context.
- **It does not replace the request sanitizer for NoSQL operators.** With `sanitize: true`, `{ "email": { "$ne": null } }` becomes
  `{ "email": {} }` *before* validation. Keep an explicit type check (`body("email").isString().bail().isEmail()`) so the empty
  object is rejected rather than passed on.
- **It does not limit size.** Body size is limited by `bodyLimit` and upload limits; array length by `isArray({ max })`.
- **It does not authenticate.** Run authentication before validation when validation should not be reachable by anonymous
  clients (it avoids leaking your rules and saves work).

## Exports

| Export | Kind | Meaning |
|---|---|---|
| `validate(...chains)` | function | Returns `RequestHandler[]`: chains + result check |
| `ValidationErrorDetail` | type | `{ field: string \| undefined; message: string }` |
| `body`, `param`, `query`, `header`, `cookie` | functions | Chain builders (from `express-validator`) |
| `checkSchema` | function | Declarative chains; wrap in `validate()` |
| `matchedData` | function | Validated and sanitized values |
| `oneOf` | function | Alternatives |
| `ValidationChain`, `Schema` | types | |

Next: [Security](./06-security.md).
