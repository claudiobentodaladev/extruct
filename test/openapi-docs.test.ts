import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import SwaggerParser from "@apidevtools/swagger-parser";
import { sessionAuth } from "../src";
import {
  createOpenApiSpec,
  errorResponses,
  jsonBody,
  jsonResponse,
  multipartBody,
  securitySchemes,
  toOpenApiPath,
} from "../src/openapi";
import { DEFAULT_DOCS_CSP, SCALAR_CDN_URL, SCALAR_INTEGRITY, createDocsRouter, renderScalarPage } from "../src/docs";
import { makeApp } from "./helpers";

beforeEach(() => void vi.spyOn(console, "error").mockImplementation(() => undefined));
afterEach(() => vi.restoreAllMocks());

const User = { type: "object", required: ["id", "email"], properties: { id: { type: "string" }, email: { type: "string", format: "email" } } };

const buildSpec = (errorFormat: "legacy" | "problem+json" = "legacy") =>
  createOpenApiSpec({
    info: { title: "Test API", version: "1.0.0", description: "Demo" },
    servers: [{ url: "https://api.example.com" }],
    tags: [{ name: "users", description: "User management" }],
    security: [{ bearerAuth: [] }],
    securitySchemes: { bearerAuth: securitySchemes.bearerAuth(), cookieAuth: securitySchemes.cookieAuth() },
    schemas: { User },
    errorFormat,
    paths: {
      [toOpenApiPath("/users/:id")]: {
        get: {
          tags: ["users"],
          summary: "Get a user",
          parameters: [
            { name: "id", in: "path", required: true, schema: { type: "string" } },
            { name: "X-Trace", in: "header", schema: { type: "string" } },
          ],
          responses: { 200: jsonResponse("The user", { $ref: "#/components/schemas/User" }), ...errorResponses(401, 404, 429) },
        },
      },
      "/users": {
        post: {
          tags: ["users"],
          requestBody: jsonBody({ $ref: "#/components/schemas/User" }),
          security: [],
          responses: { 201: jsonResponse("Created", { $ref: "#/components/schemas/User" }), ...errorResponses(400, 413, 500) },
        },
      },
      "/avatar": {
        post: { requestBody: multipartBody({ avatar: {} }, { caption: { type: "string" } }), responses: { 204: { description: "OK" }, ...errorResponses(413, 415) } },
      },
    },
  });

describe("OpenAPI spec builder", () => {
  it.each(["legacy", "problem+json"] as const)("produces a document that a real OpenAPI 3.1 validator accepts (%s)", async (format) => {
    const spec = buildSpec(format);
    await expect(SwaggerParser.validate(structuredClone(spec) as never)).resolves.toBeDefined();
  });

  it("converts Express paths and wires shared error responses to the right media type", () => {
    expect(toOpenApiPath("/a/:id/b/:sub_id")).toBe("/a/{id}/b/{sub_id}");
    const legacy = buildSpec("legacy");
    expect(legacy.components.responses.TooManyRequests!.headers).toHaveProperty("Retry-After");
    expect(Object.keys(legacy.components.responses.BadRequest!.content!)).toEqual(["application/json"]);
    expect(Object.keys(buildSpec("problem+json").components.responses.BadRequest!.content!)).toEqual(["application/problem+json"]);
  });

  it("only includes security the author declared, and rejects unknown error statuses", () => {
    expect(buildSpec().components.securitySchemes).toHaveProperty("bearerAuth");
    expect(() => errorResponses(418)).toThrow(RangeError);
    expect(createOpenApiSpec({ info: { title: "x", version: "1" }, paths: {}, includeStandardErrors: false }).components.responses).toEqual({});
  });
});

describe("interactive docs router", () => {
  const spec = buildSpec();

  it("serves the UI and the spec; the page pins the script with SRI", async () => {
    const app = makeApp({ helmet: false }, (a) => a.use(createDocsRouter({ spec, enabled: true })));
    const page = await request(app).get("/docs");
    expect(page.status).toBe(200);
    expect(page.headers["content-type"]).toMatch(/text\/html/);
    expect(page.text).toContain(`src="${SCALAR_CDN_URL}"`);
    expect(page.text).toContain(`integrity="${SCALAR_INTEGRITY}"`);
    expect(page.text).toContain('data-url="/docs/openapi.json"');
    expect(page.headers["content-security-policy"]).toBe(DEFAULT_DOCS_CSP);
    const json = await request(app).get("/docs/openapi.json");
    expect(json.body.info.title).toBe("Test API");
  });

  it("overrides the API-only helmet CSP on the docs page only", async () => {
    const app = makeApp({}, (a) => { a.use(createDocsRouter({ spec, enabled: true })); a.get("/api", (_q, r) => void r.json({})); });
    expect((await request(app).get("/docs")).headers["content-security-policy"]).toContain("cdn.jsdelivr.net");
    expect((await request(app).get("/api")).headers["content-security-policy"]).toContain("default-src 'none'");
  });

  it("supports custom paths, titles and Scalar configuration (escaped)", async () => {
    const app = makeApp({}, (a) => a.use(createDocsRouter({ spec, enabled: true, path: "/reference", title: "Acme <API>", scalar: { configuration: { theme: "purple", authentication: { preferredSecurityScheme: "bearerAuth" } } } })));
    const page = await request(app).get("/reference");
    expect(page.text).toContain("<title>Acme &lt;API&gt;</title>");
    expect(page.text).toContain("&quot;theme&quot;:&quot;purple&quot;");
    expect((await request(app).get("/reference/openapi.json")).status).toBe(200);
    expect((await request(app).get("/docs")).status).toBe(404);
  });

  it("is OFF in production by default (404) and can be force-enabled", async () => {
    const saved = process.env.NODE_ENV;
    process.env.NODE_ENV = "production";
    try {
      const off = makeApp({}, (a) => a.use(createDocsRouter({ spec })));
      expect((await request(off).get("/docs")).status).toBe(404);
      expect((await request(off).get("/docs/openapi.json")).status).toBe(404);
      const on = makeApp({}, (a) => a.use(createDocsRouter({ spec, enabled: true })));
      expect((await request(on).get("/docs")).status).toBe(200);
    } finally {
      process.env.NODE_ENV = saved;
    }
  });

  it("is ON by default outside production", async () => {
    expect((await request(makeApp({}, (a) => a.use(createDocsRouter({ spec })))).get("/docs")).status).toBe(200);
  });

  it("protect guards both the page and the spec", async () => {
    const app = makeApp({ session: { secret: "s".repeat(40) } }, (a) => a.use(createDocsRouter({ spec, protect: sessionAuth() })));
    expect((await request(app).get("/docs")).status).toBe(401);
    expect((await request(app).get("/docs/openapi.json")).status).toBe(401);
  });

  it("accepts an external spec URL, a lazy function, and a fully custom page renderer", async () => {
    const url = makeApp({}, (a) => a.use(createDocsRouter({ spec: "https://example.com/openapi.yaml" })));
    const page = await request(url).get("/docs");
    expect(page.text).toContain('data-url="https://example.com/openapi.yaml"');
    expect((await request(url).get("/docs/openapi.json")).status).toBe(404);

    const lazy = makeApp({}, (a) => a.use(createDocsRouter({ spec: async () => ({ openapi: "3.1.0", info: { title: "lazy", version: "1" }, paths: {} }) })));
    expect((await request(lazy).get("/docs/openapi.json")).body.info.title).toBe("lazy");

    const custom = makeApp({}, (a) => a.use(createDocsRouter({ spec, renderPage: ({ specUrl }) => `<html>swagger:${specUrl}</html>`, contentSecurityPolicy: false })));
    const res = await request(custom).get("/docs");
    expect(res.text).toBe("<html>swagger:/docs/openapi.json</html>");
    expect(res.headers["content-security-policy"]).toContain("default-src 'none'"); // helmet's, since the docs CSP was disabled
  });

  it("escapes attacker-influenced values in the HTML", () => {
    const html = renderScalarPage({ title: '"><script>x</script>', specUrl: '"><img src=x onerror=1>' });
    expect(html).not.toContain("<script>x</script>");
    expect(html).not.toContain('"><img');
  });

  it("a custom CDN URL drops the built-in SRI hash instead of sending a wrong one", () => {
    const html = renderScalarPage({ title: "t", specUrl: "/s" }, { cdnUrl: "https://cdn.example.com/s.js" });
    expect(html).not.toContain("integrity=");
    expect(renderScalarPage({ title: "t", specUrl: "/s" }, { cdnUrl: "https://cdn.example.com/s.js", integrity: "sha384-abc" })).toContain('integrity="sha384-abc"');
  });
});
