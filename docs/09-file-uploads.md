# 9. File uploads

An optional, storage-agnostic integration on top of [Multer](https://github.com/expressjs/multer) 2. Extruct does not parse
multipart bodies itself and does not decide where your files live.

```bash
npm install multer
npm install -D @types/multer      # TypeScript
```

```ts
import { createUpload, createDiskStorage } from "extruct/upload";

const avatars = createUpload({
  storage: createDiskStorage({ destination: "/var/app/uploads/avatars" }),   // omit for in-memory
  limits: { fileSize: 2 * 1024 * 1024, files: 1 },
  allowedMimeTypes: ["image/png", "image/jpeg", "image/webp"],
  allowedExtensions: [".png", ".jpg", ".jpeg", ".webp"],
  verifySignature: true,                                                       // check the actual bytes
});

router.post("/avatar", avatars.single("avatar", { required: true }), (req, res) => {
  // req.file is Multer's native Express.Multer.File; with disk storage req.file.filename is a generated UUID name
  res.status(201).json({ id: req.file!.filename });
});
```

Mount upload middleware **per route**, after authentication and rate limiting, not globally.

## Patterns

| Method | Result | Notes |
|---|---|---|
| `single(field, { required? })` | `req.file` | |
| `array(field, maxCount?, { required? })` | `req.files` (array) | `maxCount` defaults to `limits.files`. |
| `fields([{ name, maxCount? }], { required? })` | `req.files` (record) | `required: true` or a list of field names. |
| `none()` | `req.body` only | Any file is `UNEXPECTED_FILE_FIELD`. |
| `uploader.multer` | native `Multer` instance | For anything not covered. |

Text fields arrive in `req.body`. `getUploadedFiles(req)` returns every uploaded file regardless of method. Custom storage engines
(for example one that streams to object storage) are any Multer `StorageEngine` passed as `storage`.

## Options and defaults

| Option | Default | |
|---|---|---|
| `storage` | memory | Held in RAM: keep `fileSize` small. |
| `limits.fileSize` | 5 MiB | Per file. |
| `limits.files` | 5 | |
| `limits.fields` | 20 | Non-file fields. |
| `limits.fieldSize` | 100 KiB | |
| `limits.fieldNameSize` | 100 B | |
| `limits.parts` | `files + fields` | |
| `allowedMimeTypes` | any | Exact (`application/pdf`) or wildcard (`image/*`). Checks the **client-declared** type. |
| `allowedExtensions` | any | Last extension only, case-insensitive. |
| `fileFilter(req, file)` | none | Async-capable pre-check on metadata. |
| `verifySignature` | `false` | Checks leading bytes against known signatures (PNG, JPEG, GIF, WebP, PDF, ZIP). Must match the declared type and `allowedMimeTypes`. Types without a built-in signature are rejected when enabled. |
| `verifyContent(file, req)` | none | Post-upload hook: image decoding, antivirus, deeper inspection. |
| `cleanupOnError` | `true` | Deletes stored files (`file.path`) when validation fails. |

Limits are always finite: `Infinity`, `0` or negative values throw at startup.

## Do not trust a single signal

The MIME type and the file name come from the client. A file named `invoice.pdf` with `Content-Type: application/pdf` can contain a
script. Layers, in order of cost:

1. `allowedMimeTypes` + `allowedExtensions` reject the obvious and save bandwidth.
2. `verifySignature` ensures the content *begins like* the claimed type. It is deliberately small and proves nothing about the rest of the file.
3. `verifyContent` is where real verification belongs: decode and re-encode images, run an antivirus scanner, validate Office/PDF structure.

## File names and paths

- `createDiskStorage` always stores as `<random uuid><.ext>`. The client's name never forms a path, so traversal (`../../x`) and overwrite attacks through
  file names are impossible. The extension is kept only if it is 1-10 alphanumerics, or you derive it yourself via `extension(file)` from the *verified* type.
- Keep the original name only as metadata, passed through `sanitizeFilename(name)`.
- Never serve user uploads from a public static directory with their original content types. Serve downloads with `Content-Disposition: attachment`
  and `X-Content-Type-Options: nosniff` (Helmet sets the latter), or from a separate cookieless origin.
- A static `destination` is created at startup, so a bad path fails fast instead of per request.

## Errors

Upload errors extend `AppError`, so they use your normal error handler. Details never contain filesystem paths, stored names or file contents.

| Situation | Status | `code` | `errors` |
|---|---|---|---|
| File over `fileSize` | 413 | `FILE_TOO_LARGE` | `{ field, limit }` |
| More than `files` files | 400 | `TOO_MANY_FILES` | `{ limit }` |
| File in an undeclared field | 400 | `UNEXPECTED_FILE_FIELD` | `{ field }` |
| Type/extension/signature/custom check failed | 415 | `INVALID_FILE_TYPE` | `{ field, reason }` (`mime-type`, `extension`, `signature`, `custom`) |
| `required` and nothing uploaded | 400 | `MISSING_FILE` | `{ field }` |
| Too many parts / fields, field name or value too large | 400 | `TOO_MANY_PARTS`, `TOO_MANY_FIELDS`, `FIELD_NAME_TOO_LONG`, `FIELD_VALUE_TOO_LARGE` | |
| Malformed multipart body | 400 | `MALFORMED_MULTIPART` | |
| Anything else from Multer | 400 | `UPLOAD_FAILED` | |
| Storage failure (disk full, permissions, your engine) | 500 | `INTERNAL_SERVER_ERROR` | nothing; logged server-side |

Classes: `UploadError` (base), `FileTooLargeError`, `TooManyFilesError`, `UnexpectedFileFieldError`, `InvalidFileTypeError`, `MissingFileError`.
Field names echoed back are truncated to 100 characters. `mapMulterError(error)` is exported for custom Multer setups.

## Memory vs disk

| | Memory | Disk |
|---|---|---|
| Where | `req.file.buffer` in RAM | a temp/final file, `req.file.path` |
| Risk | Memory exhaustion: `fileSize x concurrent uploads` | Disk exhaustion and orphaned files |
| Good for | small files you process immediately and forward | larger files, or when you stream onward |
| Cleanup | automatic (GC) | Extruct deletes on its own validation failures; **you** delete files if your handler fails later, and run a janitor for orphans |

## Production

- **Object storage.** Prefer streaming straight to S3/GCS/Azure through a custom `StorageEngine`, or write to a temp directory and upload from
  there. Extruct is storage-agnostic and bundles no cloud SDK.
- **Temporary files.** Put them on a dedicated volume with a quota, outside the web root, with a scheduled cleanup of old files.
- **Antivirus / content scanning.** Use `verifyContent` to call your scanner (for example ClamAV) before accepting the file.
- **Limits at the edge.** Also cap request size in the reverse proxy; a request body is received before any application check can run.
- **Rate-limit** upload routes ([Rate limiting](./08-rate-limiting.md)) and require authentication.

## Limitations

`verifySignature` covers six formats only. Signature checks cannot detect polyglot files or malicious content inside a valid container. Multer buffers
whole files in memory when you use the default storage. There is no resumable/chunked upload support.

Next: [TypeScript](./10-typescript.md).
