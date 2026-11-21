# 1. Introduction and installation

Extruct is an **infrastructure toolkit for Express**, not an application framework. It wires the middleware every
production API needs (security headers, body parsing, rate limiting, sessions, error handling, auth helpers) with safe
defaults, and gets out of the way: Express stays your framework, every option is the native option of the underlying
package, and there is no database, ORM, DI container or mandated project structure.

> **Package name.** The package in this repository is published as `extruct`, and every import in
> these docs uses that name. If you rename the package, search-and-replace it; nothing else in the docs depends on it.

## Requirements

| | |
|---|---|
| Node.js | `>=18.18` declared. The test suite has been run on Node 22 only. |
| Express | `>=4.18 <6`. Express 4 and Express 5 are both exercised by the automated tests (see [Deployment](./12-deployment.md#express-4-and-express-5)). |
| TypeScript | Optional. Declarations ship for ESM and CommonJS; verified with TypeScript 5.9. |

## Installation

```bash
npm install extruct express
```

Optional integrations are separate entry points with **optional peer dependencies**; install them only if you use them.

| Feature | Import | Install |
|---|---|---|
| CSRF protection | `extruct/csrf` | `npm install csrf-csrf` |
| File uploads | `extruct/upload` | `npm install multer` (+ `npm install -D @types/multer` for TypeScript) |
| OpenAPI builder | `extruct/openapi` | nothing |
| Interactive API docs | `extruct/docs` | nothing (the UI is loaded from a pinned CDN URL, see [OpenAPI](./11-openapi.md)) |
| Distributed rate limiting | main entry | a store package, e.g. `npm install rate-limit-redis redis` |

The main entry (`extruct`) never imports an optional peer, so it works without them.

## What is in the box

- `createApp()` / `createRouter()`: Express with a hardened middleware pipeline and automatic async-error handling (Express 4).
- Errors: `AppError` + typed subclasses with stable `code` and `cause`, converters for third-party errors, an error handler
  that fails closed, optional RFC 9457 output.
- Auth helpers: bcrypt passwords, JWT, sessions, `authorize()`, Passport local/OAuth2 strategies. All generically typed.
- Rate limiting on top of `express-rate-limit` (any store), with presets and per-user keys.
- Request IDs, health checks, request sanitization (opt-in).
- Optional: CSRF, file uploads (Multer), OpenAPI document builder, interactive API explorer.

## What is deliberately not included

A database or ORM, a DI container, controllers/services/repositories, a cloud-storage SDK, Redis (as a requirement),
automatic route discovery, or automatic schema generation.

Next: [Quick start](./02-quick-start.md).
