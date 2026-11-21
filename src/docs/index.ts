/**
 * Optional interactive API explorer (Scalar API Reference) for an OpenAPI document you provide.
 * Disabled by default when `NODE_ENV === "production"`.
 */
import { Router } from "express";
import type { NextFunction, Request, RequestHandler, Response } from "express";

/** Pinned, SRI-protected Scalar bundle (published to npm more than two weeks before this release). */
export const SCALAR_VERSION = "1.77.0";
export const SCALAR_CDN_URL = `https://cdn.jsdelivr.net/npm/@scalar/api-reference@${SCALAR_VERSION}/dist/browser/standalone.js`;
export const SCALAR_INTEGRITY = "sha384-+7ESN8b9Ljg46TCYKedZUlhF/wfZbOt78aV/DtoU3anEElh8Q2eXsyhQ9W5lAZD4";

export type SpecSource = object | string | ((request: Request) => object | Promise<object>);

export interface PageContext {
  title: string;
  /** URL the UI should load the spec from. */
  specUrl: string;
}

export interface DocsOptions {
  /** An OpenAPI document (object or function returning one), or an absolute/relative URL string to an existing spec. */
  spec: SpecSource;
  /** Where the UI is served. Default `"/docs"`. */
  path?: string;
  /** Where an object/function `spec` is served as JSON. Default `"<path>/openapi.json"`. Ignored for URL specs. */
  specPath?: string;
  /**
   * Whether to mount anything. Default: `process.env.NODE_ENV !== "production"`. When `false`, the router has no
   * routes, so `/docs` falls through to your 404 handler. Opt in explicitly (`enabled: true`) to expose docs in production.
   */
  enabled?: boolean;
  /** Guard for BOTH the page and the spec (for example your `sessionAuth()` + `authorize({ roles: ["admin"] })`). */
  protect?: RequestHandler | readonly RequestHandler[];
  title?: string;
  /** Scalar configuration (`theme`, `authentication`, `hideDownloadButton`, ...). Serialised into the page. */
  scalar?: { configuration?: Record<string, unknown>; cdnUrl?: string; integrity?: string };
  /** Replace the page entirely (e.g. render Swagger UI or Redoc). Return a complete HTML document. */
  renderPage?: (context: PageContext) => string;
  /**
   * `Content-Security-Policy` for the docs page only (helmet's API policy would block the UI). Pass `false` to
   * send none. The default allows the pinned jsDelivr script, inline styles and same-origin API calls.
   */
  contentSecurityPolicy?: string | false;
}

export const DEFAULT_DOCS_CSP = [
  "default-src 'none'",
  "script-src https://cdn.jsdelivr.net",
  "style-src 'self' 'unsafe-inline' https://cdn.jsdelivr.net https://fonts.googleapis.com",
  "font-src https://fonts.gstatic.com https://cdn.jsdelivr.net data:",
  "img-src 'self' data: https:",
  "connect-src 'self'",
  "worker-src blob:",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
].join("; ");

const escapeHtml = (value: string): string =>
  value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

export function renderScalarPage(
  { title, specUrl }: PageContext,
  scalar: DocsOptions["scalar"] = {},
): string {
  const configuration = JSON.stringify(scalar.configuration ?? {});
  const cdnUrl = scalar.cdnUrl ?? SCALAR_CDN_URL;
  const integrity = scalar.cdnUrl ? scalar.integrity : (scalar.integrity ?? SCALAR_INTEGRITY);
  const integrityAttribute = integrity ? ` integrity="${escapeHtml(integrity)}" crossorigin="anonymous"` : "";

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="referrer" content="no-referrer">
<title>${escapeHtml(title)}</title>
</head>
<body>
<script id="api-reference" data-url="${escapeHtml(specUrl)}" data-configuration="${escapeHtml(configuration)}"></script>
<script src="${escapeHtml(cdnUrl)}"${integrityAttribute}></script>
</body>
</html>
`;
}

const trimSlash = (value: string): string => (value.length > 1 ? value.replace(/\/+$/, "") : value);

export function createDocsRouter(options: DocsOptions): Router {
  const router = Router();
  const enabled = options.enabled ?? process.env.NODE_ENV !== "production";
  if (!enabled) return router;

  const path = trimSlash(options.path ?? "/docs");
  const spec = options.spec;
  const servesSpec = typeof spec !== "string";
  const specPath = options.specPath ?? `${path === "/" ? "" : path}/openapi.json`;
  const specUrl = servesSpec ? specPath : spec;
  const title = options.title ?? "API Reference";
  const csp = options.contentSecurityPolicy === undefined ? DEFAULT_DOCS_CSP : options.contentSecurityPolicy;
  const guards = options.protect ? ([] as RequestHandler[]).concat(options.protect as RequestHandler | RequestHandler[]) : [];

  const page: RequestHandler = (_request: Request, response: Response) => {
    const html = options.renderPage
      ? options.renderPage({ title, specUrl })
      : renderScalarPage({ title, specUrl }, options.scalar);
    if (csp) response.setHeader("Content-Security-Policy", csp);
    response.set({ "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" }).type("html").send(html);
  };

  router.get(path, ...guards, page);

  if (servesSpec) {
    router.get(specPath, ...guards, (request: Request, response: Response, next: NextFunction) => {
      Promise.resolve(typeof spec === "function" ? spec(request) : spec).then(
        (document) => void response.set("Cache-Control", "no-store").json(document),
        next,
      );
    });
  }

  return router;
}
