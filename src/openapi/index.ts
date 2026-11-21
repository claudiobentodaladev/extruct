/**
 * Small, dependency-free helpers for describing the API YOU build as an OpenAPI 3.1 document.
 *
 * Extruct does not discover routes and does not generate schemas. You write (or generate with a tool of your
 * choice, for example Zod's `z.toJSONSchema()`) the JSON Schemas and list your operations; these helpers remove the
 * boilerplate: security schemes, Extruct's error shapes, shared error responses, and document assembly.
 */

export type JsonSchema = { [key: string]: unknown };
export type HttpMethod = "get" | "put" | "post" | "delete" | "options" | "head" | "patch" | "trace";

export interface OpenApiReference {
  $ref: string;
}

export interface OpenApiHeader {
  description?: string;
  schema: JsonSchema;
}

export interface OpenApiResponse {
  description: string;
  headers?: Record<string, OpenApiHeader>;
  content?: Record<string, { schema: JsonSchema | OpenApiReference; example?: unknown }>;
}

export interface OpenApiParameter {
  name: string;
  in: "query" | "header" | "path" | "cookie";
  description?: string;
  /** Path parameters are always required. */
  required?: boolean;
  schema: JsonSchema | OpenApiReference;
}

export interface OpenApiRequestBody {
  description?: string;
  required?: boolean;
  content: Record<string, { schema: JsonSchema | OpenApiReference; example?: unknown }>;
}

export type SecurityRequirement = Record<string, readonly string[]>;

export interface OpenApiOperation {
  summary?: string;
  description?: string;
  operationId?: string;
  tags?: readonly string[];
  parameters?: readonly OpenApiParameter[];
  requestBody?: OpenApiRequestBody;
  responses: Record<string, OpenApiResponse | OpenApiReference>;
  /** Overrides the document-level `security`. `[]` marks the operation as public. */
  security?: readonly SecurityRequirement[];
  deprecated?: boolean;
}

export type OpenApiPaths = Record<string, Partial<Record<HttpMethod, OpenApiOperation>>>;

export interface OpenApiInfo {
  title: string;
  version: string;
  description?: string;
  termsOfService?: string;
  contact?: { name?: string; url?: string; email?: string };
  license?: { name: string; url?: string; identifier?: string };
}

export interface OpenApiTag {
  name: string;
  description?: string;
}

export interface OpenApiSecurityScheme {
  type: "http" | "apiKey" | "oauth2" | "openIdConnect";
  [key: string]: unknown;
}

export type ErrorFormat = "legacy" | "problem+json";

export interface OpenApiDocument {
  openapi: "3.1.0";
  info: OpenApiInfo;
  servers?: { url: string; description?: string }[];
  tags?: OpenApiTag[];
  security?: SecurityRequirement[];
  paths: OpenApiPaths;
  components: {
    schemas: Record<string, JsonSchema>;
    responses: Record<string, OpenApiResponse>;
    securitySchemes: Record<string, OpenApiSecurityScheme>;
  };
}

export interface OpenApiSpecOptions {
  info: OpenApiInfo;
  servers?: { url: string; description?: string }[];
  tags?: OpenApiTag[];
  /** Default security requirements for every operation, for example `[{ bearerAuth: [] }]`. */
  security?: SecurityRequirement[];
  securitySchemes?: Record<string, OpenApiSecurityScheme>;
  /** Your reusable schemas, referenced as `#/components/schemas/<name>`. */
  schemas?: Record<string, JsonSchema>;
  paths: OpenApiPaths;
  /**
   * Which error body Extruct's error handler sends, so the shared error responses match reality:
   * `"legacy"` (default, `{ success, message, errors? }`) or `"problem+json"` (RFC 9457).
   */
  errorFormat?: ErrorFormat;
  /** Add `ErrorResponse` / `ProblemDetails` schemas and shared error responses. Default `true`. */
  includeStandardErrors?: boolean;
}

/* ----------------------------- security schemes ----------------------------- */

export const securitySchemes = {
  /** `Authorization: Bearer <jwt>`. */
  bearerAuth: (options: { description?: string; bearerFormat?: string } = {}): OpenApiSecurityScheme => ({
    type: "http",
    scheme: "bearer",
    bearerFormat: options.bearerFormat ?? "JWT",
    ...(options.description ? { description: options.description } : {}),
  }),
  /** Session cookie (what `express-session` sets). */
  cookieAuth: (options: { cookieName?: string; description?: string } = {}): OpenApiSecurityScheme => ({
    type: "apiKey",
    in: "cookie",
    name: options.cookieName ?? "connect.sid",
    ...(options.description ? { description: options.description } : {}),
  }),
  /** API key in a header. */
  apiKeyHeader: (headerName = "X-API-Key", description?: string): OpenApiSecurityScheme => ({
    type: "apiKey",
    in: "header",
    name: headerName,
    ...(description ? { description } : {}),
  }),
} as const;

/* -------------------------------- error shapes ------------------------------- */

/** Matches Extruct's default error body. `code` appears only when the handler uses `includeCode`. */
export const errorResponseSchema: JsonSchema = {
  type: "object",
  required: ["success", "message"],
  properties: {
    success: { type: "boolean", const: false },
    message: { type: "string" },
    code: { type: "string", description: "Stable machine-readable error code (when `includeCode` is enabled)." },
    errors: { description: "Structured details, for example validation errors." },
    requestId: { type: "string" },
  },
};

/** RFC 9457 problem details as emitted with `problemDetails: true`. */
export const problemDetailsSchema: JsonSchema = {
  type: "object",
  required: ["type", "title", "status"],
  properties: {
    type: { type: "string", default: "about:blank" },
    title: { type: "string" },
    status: { type: "integer" },
    detail: { type: "string" },
    code: { type: "string" },
    errors: {},
    requestId: { type: "string" },
  },
};

const ERROR_RESPONSES: Record<number, { name: string; description: string }> = {
  400: { name: "BadRequest", description: "The request is malformed or failed validation." },
  401: { name: "Unauthorized", description: "Authentication is missing or invalid." },
  403: { name: "Forbidden", description: "The authenticated user may not perform this action." },
  404: { name: "NotFound", description: "The resource does not exist." },
  413: { name: "PayloadTooLarge", description: "The request body exceeds the configured limit." },
  415: { name: "UnsupportedMediaType", description: "The content type or file type is not supported." },
  422: { name: "UnprocessableEntity", description: "The payload is syntactically valid but semantically invalid." },
  429: { name: "TooManyRequests", description: "Rate limit exceeded. Retry after the number of seconds in `Retry-After`." },
  500: { name: "InternalServerError", description: "Unexpected server error." },
  503: { name: "ServiceUnavailable", description: "The service is temporarily unavailable." },
};

function errorResponse(status: number, format: ErrorFormat): OpenApiResponse {
  const meta = ERROR_RESPONSES[status]!;
  const mediaType = format === "problem+json" ? "application/problem+json" : "application/json";
  const schema: OpenApiReference = {
    $ref: format === "problem+json" ? "#/components/schemas/ProblemDetails" : "#/components/schemas/ErrorResponse",
  };
  return {
    description: meta.description,
    ...(status === 429 || status === 503
      ? { headers: { "Retry-After": { description: "Seconds to wait before retrying.", schema: { type: "integer" } } } }
      : {}),
    content: { [mediaType]: { schema } },
  };
}

/**
 * `$ref` entries for the shared error responses, ready to spread into an operation's `responses`:
 * `responses: { 200: ..., ...errorResponses(400, 401, 429) }`.
 */
export function errorResponses(...statuses: number[]): Record<string, OpenApiReference> {
  return Object.fromEntries(
    statuses.map((status) => {
      const meta = ERROR_RESPONSES[status];
      if (!meta) throw new RangeError(`No shared error response for status ${status}.`);
      return [String(status), { $ref: `#/components/responses/${meta.name}` }];
    }),
  );
}

/* ------------------------------- small builders ------------------------------ */

export const jsonBody = (
  schema: JsonSchema | OpenApiReference,
  options: { required?: boolean; description?: string } = {},
): OpenApiRequestBody => ({
  required: options.required ?? true,
  ...(options.description ? { description: options.description } : {}),
  content: { "application/json": { schema } },
});

export const jsonResponse = (description: string, schema: JsonSchema | OpenApiReference): OpenApiResponse => ({
  description,
  content: { "application/json": { schema } },
});

/** `multipart/form-data` body with one or more binary file fields plus optional extra properties. */
export function multipartBody(
  fileFields: Record<string, { multiple?: boolean; description?: string }>,
  extraProperties: Record<string, JsonSchema> = {},
  options: { required?: boolean } = {},
): OpenApiRequestBody {
  const properties: Record<string, JsonSchema> = { ...extraProperties };
  for (const [name, meta] of Object.entries(fileFields)) {
    const file: JsonSchema = { type: "string", format: "binary", ...(meta.description ? { description: meta.description } : {}) };
    properties[name] = meta.multiple ? { type: "array", items: file } : file;
  }
  return { required: options.required ?? true, content: { "multipart/form-data": { schema: { type: "object", properties } } } };
}

/* --------------------------------- assembly ---------------------------------- */

export function createOpenApiSpec(options: OpenApiSpecOptions): OpenApiDocument {
  const format = options.errorFormat ?? "legacy";
  const standard = options.includeStandardErrors ?? true;

  const responses: Record<string, OpenApiResponse> = {};
  if (standard) {
    for (const [status, meta] of Object.entries(ERROR_RESPONSES)) responses[meta.name] = errorResponse(Number(status), format);
  }

  return {
    openapi: "3.1.0",
    info: options.info,
    ...(options.servers ? { servers: options.servers } : {}),
    ...(options.tags ? { tags: options.tags } : {}),
    ...(options.security ? { security: options.security } : {}),
    paths: options.paths,
    components: {
      schemas: {
        ...(standard ? { [format === "problem+json" ? "ProblemDetails" : "ErrorResponse"]: format === "problem+json" ? problemDetailsSchema : errorResponseSchema } : {}),
        ...options.schemas,
      },
      responses,
      securitySchemes: options.securitySchemes ?? {},
    },
  };
}

/** Converts Express path syntax (`/users/:id`) to OpenAPI (`/users/{id}`). */
export const toOpenApiPath = (expressPath: string): string => expressPath.replace(/:([A-Za-z0-9_]+)/g, "{$1}");
