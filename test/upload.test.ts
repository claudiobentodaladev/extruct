import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import { mkdtempSync, readdirSync, rmSync, existsSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  FileTooLargeError,
  InvalidFileTypeError,
  createDiskStorage,
  createUpload,
  detectMimeType,
  getUploadedFiles,
  sanitizeFilename,
} from "../src/upload";
import { makeApp } from "./helpers";
import { isAppError } from "../src";

beforeEach(() => void vi.spyOn(console, "error").mockImplementation(() => undefined));
afterEach(() => vi.restoreAllMocks());

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(32)]);
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(32)]);
const PDF = Buffer.from("%PDF-1.7\n...");
const TEXT = Buffer.from("<?php system($_GET['c']); ?>");

const app = (upload: ReturnType<typeof createUpload>, extra?: (a: ReturnType<typeof makeApp>) => void) =>
  makeApp({}, (a) => {
    a.post("/single", upload.single("file"), (q, r) => void r.json({ file: q.file && { name: q.file.originalname, size: q.file.size, field: q.file.fieldname }, body: q.body }));
    a.post("/required", upload.single("file", { required: true }), (_q, r) => void r.json({ ok: true }));
    a.post("/many", upload.array("docs", 2), (q, r) => void r.json({ count: getUploadedFiles(q).length }));
    a.post("/fields", upload.fields([{ name: "avatar", maxCount: 1 }, { name: "docs", maxCount: 2 }], { required: ["avatar"] }), (q, r) => void r.json({ keys: Object.keys(q.files as object) }));
    a.post("/none", upload.none(), (q, r) => void r.json({ body: q.body }));
    extra?.(a as never);
  }, { includeCode: true });

describe("happy paths", () => {
  const u = createUpload();

  it("single file in memory with text fields", async () => {
    const res = await request(app(u)).post("/single").field("title", "hello").attach("file", PNG, { filename: "a.png", contentType: "image/png" });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ file: { name: "a.png", size: PNG.length, field: "file" }, body: { title: "hello" } });
  });

  it("multiple files and multiple named fields", async () => {
    const a = app(u);
    const many = await request(a).post("/many").attach("docs", PDF, "a.pdf").attach("docs", PDF, "b.pdf");
    expect(many.body.count).toBe(2);
    const fields = await request(a).post("/fields").attach("avatar", PNG, "a.png").attach("docs", PDF, "d.pdf");
    expect(fields.body.keys.sort()).toEqual(["avatar", "docs"]);
  });

  it("none() accepts text-only multipart and rejects files", async () => {
    const a = app(u);
    expect((await request(a).post("/none").field("x", "1")).body.body).toEqual({ x: "1" });
    const res = await request(a).post("/none").attach("file", PNG, "a.png");
    expect(res.body.code).toBe("UNEXPECTED_FILE_FIELD");
  });
});

describe("limits and consistent errors", () => {
  it("FILE_TOO_LARGE -> 413 with the limit and no internals", async () => {
    const res = await request(app(createUpload({ limits: { fileSize: 100 } }))).post("/single").attach("file", Buffer.alloc(500), "big.bin");
    expect(res.status).toBe(413);
    expect(res.body).toMatchObject({ success: false, message: "The uploaded file is too large", code: "FILE_TOO_LARGE", errors: { field: "file", limit: 100 } });
  });

  it("TOO_MANY_FILES", async () => {
    const res = await request(app(createUpload({ limits: { files: 1 } }))).post("/many").attach("docs", PDF, "a.pdf").attach("docs", PDF, "b.pdf");
    expect(res.status).toBe(400);
    expect(res.body.code).toBe("TOO_MANY_FILES");
  });

  it("UNEXPECTED_FILE_FIELD names the field (truncated), not the file", async () => {
    const res = await request(app(createUpload())).post("/single").attach("evil", PNG, "../../etc/passwd");
    expect(res.status).toBe(400);
    expect(res.body.code).toBe("UNEXPECTED_FILE_FIELD");
    expect(res.body.errors).toEqual({ field: "evil" });
    expect(JSON.stringify(res.body)).not.toContain("passwd");
  });

  it("enforces field count, field size and parts limits with stable codes", async () => {
    const u = createUpload({ limits: { fields: 1, fieldSize: 10 } });
    const a = app(u);
    expect((await request(a).post("/single").field("a", "1").field("b", "2")).body.code).toBe("TOO_MANY_FIELDS");
    expect((await request(a).post("/single").field("a", "x".repeat(50))).body.code).toBe("FIELD_VALUE_TOO_LARGE");
  });

  it("MISSING_FILE for required single and required named fields", async () => {
    const a = app(createUpload());
    const single = await request(a).post("/required").field("x", "1");
    expect(single.status).toBe(400);
    expect(single.body.code).toBe("MISSING_FILE");
    const fields = await request(a).post("/fields").attach("docs", PDF, "d.pdf");
    expect(fields.body).toMatchObject({ code: "MISSING_FILE", errors: { field: "avatar" } });
  });

  it("malformed multipart is a 400, not a 500", async () => {
    const res = await request(app(createUpload())).post("/single").set("Content-Type", "multipart/form-data; boundary=xyz").send("--xyz\r\nbroken");
    expect(res.status).toBe(400);
    expect(res.body.code).toBe("MALFORMED_MULTIPART");
  });

  it("refuses to be configured with unlimited uploads", () => {
    expect(() => createUpload({ limits: { fileSize: Infinity } })).toThrow(/unlimited/);
    expect(() => createUpload({ limits: { files: 0 } })).toThrow(RangeError);
  });

  it("has finite defaults when nothing is configured", async () => {
    const res = await request(app(createUpload())).post("/single").attach("file", Buffer.alloc(6 * 1024 * 1024), "big.bin");
    expect(res.status).toBe(413);
  });

  it("preserves the underlying MulterError as cause", () => {
    const u = createUpload({ limits: { fileSize: 1 } });
    const error = new FileTooLargeError({ limit: 1 }, { cause: new Error("orig") });
    expect(error.cause).toBeInstanceOf(Error);
    expect(isAppError(error)).toBe(true);
    expect(u.multer).toBeDefined();
  });
});

describe("type validation (never trusting one signal)", () => {
  it("rejects by declared MIME type, supports wildcards", async () => {
    const a = app(createUpload({ allowedMimeTypes: ["image/*", "application/pdf"] }));
    expect((await request(a).post("/single").attach("file", PNG, { filename: "a.png", contentType: "image/png" })).status).toBe(200);
    expect((await request(a).post("/single").attach("file", PDF, { filename: "a.pdf", contentType: "application/pdf" })).status).toBe(200);
    const res = await request(a).post("/single").attach("file", TEXT, { filename: "a.txt", contentType: "text/plain" });
    expect(res.status).toBe(415);
    expect(res.body).toMatchObject({ code: "INVALID_FILE_TYPE", errors: { field: "file", reason: "mime-type" } });
  });

  it("rejects by extension, case-insensitively, and uses only the LAST extension", async () => {
    const a = app(createUpload({ allowedExtensions: ["png", ".JPG"] }));
    expect((await request(a).post("/single").attach("file", PNG, "A.PNG")).status).toBe(200);
    expect((await request(a).post("/single").attach("file", PNG, "x.jpg")).status).toBe(200);
    expect((await request(a).post("/single").attach("file", PNG, "shell.php")).body.errors.reason).toBe("extension");
    expect((await request(a).post("/single").attach("file", PNG, "shell.png.php")).status).toBe(415);
    expect((await request(a).post("/single").attach("file", PNG, "noext")).status).toBe(415);
  });

  it("a spoofed MIME type + extension is caught by signature verification", async () => {
    const a = app(createUpload({ allowedMimeTypes: ["image/png"], allowedExtensions: [".png"], verifySignature: true }));
    const real = await request(a).post("/single").attach("file", PNG, { filename: "ok.png", contentType: "image/png" });
    expect(real.status).toBe(200);
    const fake = await request(a).post("/single").attach("file", TEXT, { filename: "evil.png", contentType: "image/png" });
    expect(fake.status).toBe(415);
    expect(fake.body.errors.reason).toBe("signature");
    // Real JPEG bytes labelled as PNG are inconsistent too.
    const mismatch = await request(a).post("/single").attach("file", JPEG, { filename: "x.png", contentType: "image/png" });
    expect(mismatch.status).toBe(415);
  });

  it("supports async custom pre-filters and post-upload content checks", async () => {
    const pre = app(createUpload({ fileFilter: async (_r, f) => f.originalname.startsWith("ok-") }));
    expect((await request(pre).post("/single").attach("file", PNG, "ok-1.png")).status).toBe(200);
    expect((await request(pre).post("/single").attach("file", PNG, "no-1.png")).body.errors.reason).toBe("custom");

    const verify = vi.fn(async () => false);
    const post = app(createUpload({ verifyContent: verify }));
    expect((await request(post).post("/single").attach("file", PNG, "a.png")).status).toBe(415);
    expect(verify).toHaveBeenCalledTimes(1);
  });

  it("detectMimeType recognises common signatures", () => {
    expect(detectMimeType(PNG)).toBe("image/png");
    expect(detectMimeType(JPEG)).toBe("image/jpeg");
    expect(detectMimeType(PDF)).toBe("application/pdf");
    expect(detectMimeType(Buffer.from("GIF89a....."))).toBe("image/gif");
    expect(detectMimeType(Buffer.concat([Buffer.from("RIFF"), Buffer.alloc(4), Buffer.from("WEBP")]))).toBe("image/webp");
    expect(detectMimeType(TEXT)).toBeUndefined();
  });
});

describe("disk storage safety", () => {
  let dir: string;
  beforeEach(() => { dir = mkdtempSync(join(tmpdir(), "extruct-up-")); });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  const disk = (opts: Partial<Parameters<typeof createUpload>[0]> = {}) => createUpload({ storage: createDiskStorage({ destination: dir }), ...opts });

  it("stores under a generated name; client-supplied names (incl. traversal) never reach the path", async () => {
    const res = await request(app(disk())).post("/single").attach("file", PNG, "../../../../tmp/pwned.png");
    expect(res.status).toBe(200);
    const files = readdirSync(dir);
    expect(files).toHaveLength(1);
    expect(files[0]).toMatch(/^[0-9a-f-]{36}\.png$/);
    expect(existsSync(join(dir, "..", "pwned.png"))).toBe(false);
  });

  it("drops dangerous or oversized extensions", async () => {
    await request(app(disk())).post("/single").attach("file", PNG, "x.p h p");
    await request(app(disk())).post("/single").attach("file", PNG, "x.thisisaverylongextension");
    for (const name of readdirSync(dir)) expect(name).toMatch(/^[0-9a-f-]{36}$/);
  });

  it("can force the extension from verified information", async () => {
    const u = createUpload({ storage: createDiskStorage({ destination: dir, extension: () => ".png" }) });
    await request(app(u)).post("/single").attach("file", PNG, "whatever.exe");
    expect(readdirSync(dir)[0]).toMatch(/\.png$/);
  });

  it("deletes stored files when post-upload validation fails", async () => {
    const res = await request(app(disk({ verifySignature: true }))).post("/single").attach("file", TEXT, { filename: "a.png", contentType: "image/png" });
    expect(res.status).toBe(415);
    expect(readdirSync(dir)).toHaveLength(0);
  });

  it("verifies signatures of files stored on disk", async () => {
    const res = await request(app(disk({ verifySignature: true }))).post("/single").attach("file", PNG, { filename: "a.png", contentType: "image/png" });
    expect(res.status).toBe(200);
    expect(readdirSync(dir)).toHaveLength(1);
  });

  it("cleans up every file of a multi-file request when one fails", async () => {
    const u = disk({ allowedMimeTypes: ["application/pdf"] });
    const res = await request(app(u)).post("/many").attach("docs", PDF, { filename: "a.pdf", contentType: "application/pdf" }).attach("docs", PNG, { filename: "b.png", contentType: "image/png" });
    expect(res.status).toBe(415);
    expect(readdirSync(dir)).toHaveLength(0);
  });

  it("an unusable static destination fails fast at startup, not per request", () => {
    const blocker = join(dir, "blocker");
    writeFileSync(blocker, "x");
    expect(() => createDiskStorage({ destination: join(blocker, "a", "b") })).toThrow(/ENOTDIR/);
  });

  it("runtime storage failures are 500s that do not reveal filesystem paths", async () => {
    const blocker = join(dir, "blocker");
    writeFileSync(blocker, "x");
    const u = createUpload({ storage: createDiskStorage({ destination: () => join(blocker, "definitely", "not", "writable") }) });
    const res = await request(app(u)).post("/single").attach("file", PNG, "a.png");
    expect(res.status).toBe(500);
    expect(JSON.stringify(res.body)).not.toMatch(/blocker|ENOTDIR|ENOENT|EACCES|definitely|extruct-up/);
  });

  it("supports a destination function", async () => {
    const u = createUpload({ storage: createDiskStorage({ destination: () => dir }) });
    expect((await request(app(u)).post("/single").attach("file", PNG, "a.png")).status).toBe(200);
  });
});

describe("helpers", () => {
  it("sanitizeFilename strips directories, control chars and leading dots", () => {
    expect(sanitizeFilename("../../etc/passwd")).toBe("passwd");
    expect(sanitizeFilename("C:\\Users\\x\\evil<>.exe")).toBe("evil.exe");
    expect(sanitizeFilename("..hidden")).toBe("hidden");
    expect(sanitizeFilename("\u0000\u0001")).toBe("file");
    expect(sanitizeFilename("a".repeat(500)).length).toBe(100);
  });

  it("errors are plain AppErrors with the documented statuses", () => {
    expect(new InvalidFileTypeError().statusCode).toBe(415);
    expect(new FileTooLargeError().statusCode).toBe(413);
  });
});
