# 11. OpenAPI and interactive documentation

Extruct does not own your routes, so it **does not discover endpoints and does not generate schemas**. You describe your operations;
Extruct removes the boilerplate (security schemes, Extruct's own error shapes, shared error responses, document assembly) and can serve an
interactive explorer for the result. Both pieces are optional and have no runtime dependencies.

## Describing your API

```ts
import {
  createOpenApiSpec, errorResponses, jsonBody, jsonResponse, multipartBody, securitySchemes, toOpenApiPath,
} from "extruct/openapi";

// Your JSON Schemas. Write them by hand, or generate them from the validation library you already use
// (any tool that emits JSON Schema works; Extruct has no opinion and bundles none).
const User = {
  type: "object",
  required: ["id", "email"],
  properties: { id: { type: "string" }, email: { type: "string", format: "email" } },
};

export const spec = createOpenApiSpec({
  info: { title: "Acme API", version: "1.0.0", description: "Public API" },
  servers: [{ url: "https://api.example.com" }],
  tags: [{ name: "users", description: "User management" }],
  security: [{ bearerAuth: [] }],                                        // default for every operation
  securitySchemes: { bearerAuth: securitySchemes.bearerAuth(), cookieAuth: securitySchemes.cookieAuth() },
  schemas: { User },
  errorFormat: "legacy",                                                 // or "problem+json" if you enabled problemDetails
  paths: {
    [toOpenApiPath("/users/:id")]: {                                     // "/users/{id}"
      get: {
        tags: ["users"],
        summary: "Get a user",
        parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }],
        responses: {
          200: jsonResponse("The user", { $ref: "#/components/schemas/User" }),
          ...errorResponses(401, 404, 429),                              // $refs to shared responses
        },
      },
    },
    "/users": {
      post: {
        tags: ["users"],
        security: [],                                                    // public endpoint
        requestBody: jsonBody({ $ref: "#/components/schemas/User" }),
        responses: { 201: jsonResponse("Created", { $ref: "#/components/schemas/User" }), ...errorResponses(400, 413, 500) },
      },
    },
    "/avatar": {
      post: { requestBody: multipartBody({ avatar: {} }, { caption: { type: "string" } }), responses: { 204: { description: "OK" }, ...errorResponses(413, 415) } },
    },
  },
});
```

| Helper | Purpose |
|---|---|
| `createOpenApiSpec(options)` | Assembles an OpenAPI **3.1.0** document: `info`, `servers`, `tags`, `paths`, `components`. |
| `securitySchemes.bearerAuth()` / `.cookieAuth({ cookieName })` / `.apiKeyHeader(name)` | Ready-made `components.securitySchemes`. |
| `errorResponses(...statuses)` | `$ref`s to shared responses for 400, 401, 403, 404, 413, 415, 422, 429, 500, 503. 429 and 503 document `Retry-After`. |
| `errorResponseSchema` / `problemDetailsSchema` | The schemas for Extruct's default error body and for RFC 9457. Added to `components.schemas` automatically (`includeStandardErrors: false` to skip). |
| `jsonBody`, `jsonResponse`, `multipartBody` | Small builders. |
| `toOpenApiPath("/a/:id")` | Express path to OpenAPI path syntax. |

Generated documents are validated against the OpenAPI 3.1 specification in Extruct's own tests (with `@apidevtools/swagger-parser`). Your
schemas and operations are your responsibility: keep them next to the routes and, ideally, share the same schema between the runtime validator and the docs
so they cannot drift. Parameters, headers and cookies are described with `parameters`; authentication per operation with `security`.

## Interactive API explorer

```ts
import { createDocsRouter } from "extruct/docs";

app.use(createDocsRouter({ spec }));            // UI at /docs, JSON at /docs/openapi.json
```

| Option | Default | |
|---|---|---|
| `spec` | required | An OpenAPI object, a function (sync/async, receives the request), or a URL string for a spec you host elsewhere. |
| `path` | `"/docs"` | UI path. |
| `specPath` | `"<path>/openapi.json"` | Where an object/function spec is served. Not used for URL specs. |
| `enabled` | `NODE_ENV !== "production"` | When `false` **nothing is mounted**: `/docs` falls through to your 404. |
| `protect` | none | Middleware (or array) guarding both the page and the spec, e.g. `[sessionAuth(), authorize({ roles: ["admin"] })]`. |
| `title` | `"API Reference"` | |
| `scalar.configuration` | `{}` | Passed to Scalar (theme, preferred authentication scheme, ...). |
| `scalar.cdnUrl` / `scalar.integrity` | pinned version + SRI | Overriding `cdnUrl` drops the built-in hash unless you give `integrity`. |
| `renderPage(context)` | Scalar page | Return a full HTML document to use another UI (Swagger UI, Redoc). |
| `contentSecurityPolicy` | `DEFAULT_DOCS_CSP` | CSP of the docs page only; `false` sends none. |

**Production.** Docs are off in production unless you opt in with `enabled: true`. If you do, put `protect` in front of them: an API description is a map of your
attack surface. Do not enable it publicly for internal or admin endpoints.

**How the page loads.** The built-in page loads Scalar's browser bundle from jsDelivr at a pinned version (`SCALAR_VERSION`) with a Subresource Integrity hash
(`SCALAR_INTEGRITY`), so a changed or tampered file is refused by the browser. It needs outbound access to `cdn.jsdelivr.net`; air-gapped environments should
self-host the bundle and use `renderPage` or `scalar.cdnUrl`. Because Helmet's API-only CSP would block the page, the docs route sets its own CSP
(script from jsDelivr, same-origin `connect-src`); "Try it" requests to other origins need you to extend `connect-src` through `contentSecurityPolicy`.

**What is verified.** The tests cover routing, production disabling, protection, escaping, the CSP header, the SRI attributes and spec validity. They do not run a
browser, so the rendering of the Scalar bundle itself under the default CSP has not been checked end to end; if your environment needs different CSP directives, set
`contentSecurityPolicy`.

Next: [Deployment](./12-deployment.md).
