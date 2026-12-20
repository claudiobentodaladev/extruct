# 11. File uploads

An optional, storage-agnostic integration on top of [Multer](https://github.com/expressjs/multer) 2. Extruct does not parse
multipart bodies itself and does not decide where your files live. What it adds: finite limits, type checks, random file names,
cleanup on failure and typed errors that flow through your error handler.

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

Text fields arrive in `req.body`. `getUploadedFiles(req)` returns every uploaded file regardless of method.

```ts
// Several named fields, "cover" is mandatory
router.post("/gallery",
  gallery.fields([{ name: "cover", maxCount: 1 }, { name: "photos", maxCount: 10 }], { required: ["cover"] }),
  (req, res) => {
    const files = req.files as Record<string, Express.Multer.File[]>;
    res.json({ cover: files.cover[0].originalname, photos: files.photos?.length ?? 0 });
  });

// Text-only multipart form
router.post("/feedback", feedbackForm.none(), (req, res) => res.json(req.body));
```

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
| `allowedExtensions` | any | Last extension only, case-insensitive, with or without the dot. |
| `fileFilter(req, file)` | none | Async-capable pre-check on metadata (`fieldname`, `originalname`, `mimetype`, `encoding`). |
| `verifySignature` | `false` | Checks leading bytes against known signatures (PNG, JPEG, GIF, WebP, PDF, ZIP). Must match the declared type and `allowedMimeTypes`. Types without a built-in signature are rejected when enabled. |
| `verifyContent(file, req)` | none | Post-upload hook: image decoding, antivirus, deeper inspection. |
| `cleanupOnError` | `true` | Deletes stored files (`file.path`) when validation fails. |

Limits are always finite: `Infinity`, `0` or negative values throw at startup
(`upload limits.fileSize must be a finite positive number (unlimited uploads are not allowed).`).

### Order of checks

1. **Before storing** (per file, from the headers): `allowedMimeTypes`, then `allowedExtensions`, then `fileFilter`. Failures never touch storage.
2. **Multer limits** while streaming: size, count, parts, field sizes.
3. **After storing**: the `required` check, then `verifySignature`, then `verifyContent`.
4. On any failure with `cleanupOnError`, stored files that have a `path` are deleted, then the error is passed to your handler.

Verified on disk storage: after failed uploads (too large, wrong extension, wrong MIME type, bad signature, unexpected field, too many
files, missing required field) no stray files remained in the destination.

## Do not trust a single signal

The MIME type and the file name come from the client. A file named `invoice.pdf` with `Content-Type: application/pdf` can contain a
script. Layers, in order of cost:

1. `allowedMimeTypes` + `allowedExtensions` reject the obvious and save bandwidth.
2. `verifySignature` ensures the content *begins like* the claimed type. It is deliberately small and proves nothing about the rest of the file.
3. `verifyContent` is where real verification belongs: decode and re-encode images, run an antivirus scanner, validate Office/PDF structure.

```ts
import sharp from "sharp";                                           // example: your own dependency

const images = createUpload({
  allowedMimeTypes: ["image/png", "image/jpeg"],
  verifySignature: true,
  verifyContent: async (file) => {
    try { await sharp(file.buffer).metadata(); return true; } catch { return false; }   // must decode as an image
  },
});
```

`verifyContent` returns `false` to reject with `INVALID_FILE_TYPE` (`reason: "custom"`); a thrown error is forwarded as-is (a plain
`Error` becomes a `500`).

`verifySignature` rules: the detected type (from `detectMimeType`) must equal the declared type; ZIP-based formats (Office, EPUB,
JAR...) detect as `application/zip` and are accepted when the declared type starts with `application/`; if `allowedMimeTypes` is set the
declared type must be in it; anything with no built-in signature (for example `text/plain` or SVG) is rejected.

## File names and paths

- `createDiskStorage` always stores as `<random uuid><.ext>`. The client's name never forms a path, so traversal (`../../x`) and
  overwrite attacks through file names are impossible. The extension is kept only if it is 1-10 alphanumerics, or you derive it
  yourself via `extension(file)` from the *verified* type.
- Keep the original name only as metadata, passed through `sanitizeFilename(name)`.
- Never serve user uploads from a public static directory with their original content types. Serve downloads with
  `Content-Disposition: attachment` and `X-Content-Type-Options: nosniff` (Helmet sets the latter), or from a separate cookieless origin.
- A static `destination` is created at startup, so a bad path fails fast instead of per request.

```ts
const storage = createDiskStorage({
  destination: "/var/app/uploads",
  extension: (file) => ({ "image/png": ".png", "image/jpeg": ".jpg" }[file.mimetype] ?? ""),   // derive, do not trust the name
});
// destination may also be a function (never derive it from user input):
createDiskStorage({ destination: (req, file) => `/var/app/uploads/${(req as any).user.tenantId}` });
```

`sanitizeFilename(name, maxLength = 100)` strips directories, control characters, `<>:"|?*` and leading dots, and caps the length;
the empty result becomes `"file"`. Verified: `../../etc/passwd` gives `passwd`, `..hidden.txt` gives `hidden.txt`, `a<b>:c.txt` gives `abc.txt`.
It is for metadata and display, never an unchecked storage path.

## Errors

Upload errors extend `AppError`, so they use your normal error handler. Details never contain filesystem paths, stored names or file
contents. Responses below were captured from a running app.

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

Examples:

```json
{ "success": false, "message": "The uploaded file is too large", "errors": { "field": "avatar", "limit": 1024 } }
{ "success": false, "message": "This file type is not allowed", "errors": { "field": "avatar", "reason": "signature" } }
{ "success": false, "message": "A file is required", "errors": { "field": "avatar" } }
{ "success": false, "message": "Too many files were uploaded", "errors": { "limit": 2 } }
```

Classes: `UploadError` (base, `400` `UPLOAD_FAILED`), `FileTooLargeError`, `TooManyFilesError`, `UnexpectedFileFieldError`,
`InvalidFileTypeError`, `MissingFileError`. Details are typed as `UploadErrorDetails` (`field?`, `limit?`, `reason?`). Field names echoed
back are truncated to 100 characters (`safeField`). `mapMulterError(error, limits?)` is exported for custom Multer setups.

Throw them yourself for your own checks:

```ts
import { InvalidFileTypeError } from "extruct/upload";
if (!(await isRealImage(req.file!.buffer))) throw new InvalidFileTypeError({ field: "avatar", reason: "custom" });
```

## Memory vs disk

| | Memory | Disk |
|---|---|---|
| Where | `req.file.buffer` in RAM | a temp/final file, `req.file.path` |
| Risk | Memory exhaustion: `fileSize x concurrent uploads` | Disk exhaustion and orphaned files |
| Good for | small files you process immediately and forward | larger files, or when you stream onward |
| Cleanup | automatic (GC) | Extruct deletes on its own validation failures; **you** delete files if your handler fails later, and run a janitor for orphans |

Verified in-memory result: `req.file.buffer` is a `Buffer` and `size` is the byte length. Verified disk result: `req.file` has
`fieldname`, `originalname`, `encoding`, `mimetype`, `path`, `destination`, `filename` (`<uuid>.png`), `size`.

## Custom storage (object storage)

Any Multer `StorageEngine` works as `storage`, for example one that streams to S3/GCS/Azure. Skeleton:

```ts
import type { StorageEngine } from "extruct/upload";

const s3Storage: StorageEngine = {
  _handleFile(req, file, callback) {
    const key = `uploads/${crypto.randomUUID()}`;
    uploadStream(key, file.stream)                                    // your SDK
      .then((size) => callback(null, { path: key, size } as Partial<Express.Multer.File>))
      .catch(callback);
  },
  _removeFile(_req, file, callback) {
    deleteObject(file.path).then(() => callback(null), callback);
  },
};

const docs = createUpload({ storage: s3Storage, limits: { fileSize: 10 * 1024 * 1024 }, allowedMimeTypes: ["application/pdf"] });
```

Be aware of how Extruct's cleanup interacts: `cleanupOnError` deletes `file.path` **from the local filesystem** (it calls `unlink`).
For remote engines, do not return a local-looking `path` you do not want unlinked, set `cleanupOnError: false`, and remove rejected
objects yourself (for example in `verifyContent` or an error middleware). Signature checks read `file.buffer` or, for a local
`file.path`, the first bytes of the file; a streaming-to-remote engine has neither, so use `verifyContent` or inspect the stream.
The engine skeleton above is illustrative; behaviour with real cloud SDKs is not covered by Extruct's tests.

## Reading, validating and responding

```ts
router.post(
  "/documents",
  requireAuth, createRateLimiterPreset("sensitive"),
  docs.single("file", { required: true }),
  ...validate(body("title").trim().notEmpty().isLength({ max: 120 })),    // after multer: req.body is populated
  async (req, res) => {
    const file = req.file!;
    const record = await db.documents.create({
      storedAs: file.filename,
      originalName: sanitizeFilename(file.originalname),                  // metadata only
      mimeType: file.mimetype,
      size: file.size,
      title: matchedData(req).title,
    });
    sendSuccess(res, { status: 201, message: "Uploaded", data: { id: record.id } });
  },
);
```

If your handler fails after Extruct accepted the file, delete the stored file yourself (try/catch or an error middleware).

Serving a download safely:

```ts
router.get("/documents/:id/download", requireAuth, async (req, res) => {
  const doc = await db.documents.findOwned(req.params.id, requireUser<AppUser>(req).id);   // authorize!
  if (!doc) throw new NotFoundError("Document not found");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.download(path.join(UPLOAD_DIR, doc.storedAs), sanitizeFilename(doc.originalName));   // Content-Disposition: attachment
});
```

## Lower-level helpers

| Helper | Purpose |
|---|---|
| `detectMimeType(head)` | Returns `image/png`, `image/jpeg`, `image/gif`, `image/webp`, `application/pdf`, `application/zip` or `undefined` from the first bytes |
| `readHead(path, length = 16)` | Reads the first bytes of a file |
| `SIGNATURE_BYTES` | `16`, the number of bytes `detectMimeType` needs |
| `getUploadedFiles(req)` | All files multer attached, any method |
| `mapMulterError(error, limits?)` | Multer error to Extruct error, or `undefined` |
| `sanitizeFilename(name, max?)` | Safe display/metadata file name |

## Production

- **Object storage.** Prefer streaming straight to S3/GCS/Azure through a custom `StorageEngine`, or write to a temp directory and
  upload from there. Extruct is storage-agnostic and bundles no cloud SDK.
- **Temporary files.** Put them on a dedicated volume with a quota, outside the web root, with a scheduled cleanup of old files.
- **Antivirus / content scanning.** Use `verifyContent` to call your scanner (for example ClamAV) before accepting the file.
- **Limits at the edge.** Also cap request size in the reverse proxy; a request body is received before any application check can run.
- **Rate-limit** upload routes ([Rate limiting](./10-rate-limiting.md)) and require authentication.
- **CSRF.** Cookie-authenticated upload endpoints need [CSRF protection](./07-csrf.md); send the token in the `X-CSRF-Token` header (the
  multipart body is parsed after CSRF runs, so a `_csrf` form field is not visible to it).

## Limitations

`verifySignature` covers six formats only. Signature checks cannot detect polyglot files or malicious content inside a valid container.
Multer buffers whole files in memory when you use the default storage. There is no resumable/chunked upload support.

Next: [Responses, request IDs and environment](./12-responses-and-utilities.md).
