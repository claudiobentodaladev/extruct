/**
 * Optional, storage-agnostic file upload integration built on Multer.
 * Install the peer dependencies first: `npm install multer` and (TypeScript) `npm install -D @types/multer`.
 */
import multer from "multer";
import type { Multer, StorageEngine } from "multer";
import type { NextFunction, Request, RequestHandler, Response } from "express";
import { randomUUID } from "node:crypto";
import { unlink } from "node:fs/promises";
import { extname } from "node:path";
import { isAppError } from "../errors/app-error";
import {
  FileTooLargeError,
  InvalidFileTypeError,
  MissingFileError,
  TooManyFilesError,
  UnexpectedFileFieldError,
  UploadError,
  safeField,
} from "./errors";
import { detectMimeType, readHead } from "./signatures";

export * from "./errors";
export { detectMimeType, readHead, SIGNATURE_BYTES } from "./signatures";
export type { Multer, StorageEngine } from "multer";

/** The Multer file object (`request.file` / `request.files`). */
export type UploadedFile = Express.Multer.File;

export interface UploadLimits {
  /** Max size of a single file in bytes. Default 5 MiB. */
  fileSize?: number;
  /** Max number of files per request. Default 5. */
  files?: number;
  /** Max number of non-file fields. Default 20. */
  fields?: number;
  /** Max size of a non-file field value in bytes. Default 100 KiB. */
  fieldSize?: number;
  /** Max field name size in bytes. Default 100. */
  fieldNameSize?: number;
  /** Max parts (files + fields). Default `files + fields`. Always finite. */
  parts?: number;
}

export interface UploadOptions {
  /** Any Multer storage engine. Default: in-memory (buffers are held in RAM; keep `fileSize` small). */
  storage?: StorageEngine;
  limits?: UploadLimits;
  /** Exact types (`"application/pdf"`) or wildcards (`"image/*"`). Checked against the client-declared type. */
  allowedMimeTypes?: readonly string[];
  /** Allowed final extensions, with or without the dot, case-insensitive. */
  allowedExtensions?: readonly string[];
  /** Custom pre-upload check on file metadata (no content yet). Return `false` to reject. */
  fileFilter?: (request: Request, file: Pick<UploadedFile, "fieldname" | "originalname" | "mimetype" | "encoding">) => boolean | Promise<boolean>;
  /**
   * Check the actual leading bytes of each stored file against {@link detectMimeType}. The detected type must be
   * in `allowedMimeTypes` (when set) and agree with the declared type. Types without a known signature are rejected.
   */
  verifySignature?: boolean;
  /** Custom content check after the upload completes (virus scan, image decoding, ...). Return `false` to reject. */
  verifyContent?: (file: UploadedFile, request: Request) => boolean | Promise<boolean>;
  /** Delete stored files when validation fails. Default `true`. Only applies to storage that sets `file.path`. */
  cleanupOnError?: boolean;
}

export interface RequiredOption {
  /** Reject with {@link MissingFileError} when no file arrives. Default `false`. */
  required?: boolean;
}

export interface Uploader {
  /** One file in `field` -> `request.file`. */
  single(field: string, options?: RequiredOption): RequestHandler;
  /** Many files in one `field` -> `request.files` (array). `maxCount` defaults to `limits.files`. */
  array(field: string, maxCount?: number, options?: RequiredOption): RequestHandler;
  /** Several named fields -> `request.files` (record). `required` may be a list of field names that must be present. */
  fields(
    fields: readonly { name: string; maxCount?: number }[],
    options?: { required?: boolean | readonly string[] },
  ): RequestHandler;
  /** Multipart text fields only; any file is rejected as unexpected. */
  none(): RequestHandler;
  /** The configured native Multer instance, for anything not covered above. */
  readonly multer: Multer;
}

const MIB = 1024 * 1024;

function resolveLimits(limits: UploadLimits = {}): Required<UploadLimits> {
  const resolved = {
    fileSize: limits.fileSize ?? 5 * MIB,
    files: limits.files ?? 5,
    fields: limits.fields ?? 20,
    fieldSize: limits.fieldSize ?? 100 * 1024,
    fieldNameSize: limits.fieldNameSize ?? 100,
    parts: 0,
  };
  resolved.parts = limits.parts ?? resolved.files + resolved.fields;

  for (const [name, value] of Object.entries(resolved)) {
    if (!Number.isFinite(value) || value <= 0) {
      throw new RangeError(`upload limits.${name} must be a finite positive number (unlimited uploads are not allowed).`);
    }
  }
  return resolved;
}

const normaliseExtension = (value: string): string => (value.startsWith(".") ? value : `.${value}`).toLowerCase();

function mimeAllowed(mime: string, allowed: readonly string[]): boolean {
  const type = mime.toLowerCase().split(";")[0]!.trim();
  return allowed.some((rule) => {
    const pattern = rule.toLowerCase();
    return pattern.endsWith("/*") ? type.startsWith(pattern.slice(0, -1)) : type === pattern;
  });
}

/** Multer's own limit errors -> Extruct upload errors. Returns `undefined` for errors that are not upload-related. */
export function mapMulterError(error: unknown, limits?: Pick<Required<UploadLimits>, "fileSize" | "files">): Error | undefined {
  if (error instanceof multer.MulterError) {
    const field = safeField(error.field);
    switch (error.code) {
      case "LIMIT_FILE_SIZE":
        return new FileTooLargeError({ field, limit: limits?.fileSize }, { cause: error });
      case "LIMIT_FILE_COUNT":
        return new TooManyFilesError({ limit: limits?.files }, { cause: error });
      case "LIMIT_UNEXPECTED_FILE":
        return new UnexpectedFileFieldError({ field }, { cause: error });
      case "LIMIT_PART_COUNT":
        return new UploadError("The request contains too many parts", undefined, { code: "TOO_MANY_PARTS", cause: error });
      case "LIMIT_FIELD_COUNT":
        return new UploadError("The request contains too many fields", undefined, { code: "TOO_MANY_FIELDS", cause: error });
      case "LIMIT_FIELD_KEY":
        return new UploadError("A field name is too long", { field }, { code: "FIELD_NAME_TOO_LONG", cause: error });
      case "LIMIT_FIELD_VALUE":
        return new UploadError("A field value is too large", { field }, { code: "FIELD_VALUE_TOO_LARGE", cause: error });
      default:
        return new UploadError("The file upload failed", { field }, { cause: error });
    }
  }
  // Busboy reports malformed multipart bodies as plain errors.
  if (
    error instanceof Error &&
    /^(Multipart:|Unexpected end of|Malformed part|Part terminated|Missing Content-Type|Boundary)/i.test(error.message)
  ) {
    return new UploadError("The multipart request is malformed", undefined, { code: "MALFORMED_MULTIPART", cause: error });
  }
  return undefined;
}

/** All files multer attached to the request, regardless of which `single/array/fields` was used. */
export function getUploadedFiles(request: Request): UploadedFile[] {
  const files: UploadedFile[] = [];
  if (request.file) files.push(request.file);
  const attached = request.files;
  if (Array.isArray(attached)) files.push(...attached);
  else if (attached) files.push(...Object.values(attached).flat());
  return files;
}

async function removeStoredFiles(files: readonly UploadedFile[]): Promise<void> {
  await Promise.allSettled(files.filter((file) => file.path).map((file) => unlink(file.path)));
}

export function createUpload(options: UploadOptions = {}): Uploader {
  const limits = resolveLimits(options.limits);
  const extensions = options.allowedExtensions?.map(normaliseExtension);
  const cleanup = options.cleanupOnError ?? true;

  const instance = multer({
    storage: options.storage ?? multer.memoryStorage(),
    limits,
    fileFilter(request, file, callback) {
      const field = safeField(file.fieldname);

      if (options.allowedMimeTypes && !mimeAllowed(file.mimetype, options.allowedMimeTypes)) {
        return callback(new InvalidFileTypeError({ field, reason: "mime-type" }));
      }
      if (extensions && !extensions.includes(extname(file.originalname).toLowerCase())) {
        return callback(new InvalidFileTypeError({ field, reason: "extension" }));
      }
      if (!options.fileFilter) return callback(null, true);

      Promise.resolve(options.fileFilter(request, file)).then(
        (accepted) => (accepted ? callback(null, true) : callback(new InvalidFileTypeError({ field, reason: "custom" }))),
        (error) => callback(error as Error),
      );
    },
  });

  async function validateStored(request: Request): Promise<void> {
    for (const file of getUploadedFiles(request)) {
      const field = safeField(file.fieldname);

      if (options.verifySignature) {
        const head = file.buffer ?? (file.path ? await readHead(file.path) : undefined);
        const detected = head ? detectMimeType(head) : undefined;
        const declared = file.mimetype.toLowerCase().split(";")[0]!.trim();
        const consistent =
          detected !== undefined &&
          (detected === declared || (detected === "application/zip" && declared.startsWith("application/"))) &&
          (!options.allowedMimeTypes || mimeAllowed(declared, options.allowedMimeTypes));
        if (!consistent) throw new InvalidFileTypeError({ field, reason: "signature" });
      }

      if (options.verifyContent && !(await options.verifyContent(file, request))) {
        throw new InvalidFileTypeError({ field, reason: "custom" });
      }
    }
  }

  function compose(
    handler: RequestHandler,
    check?: (request: Request) => void,
  ): RequestHandler {
    return function uploadMiddleware(request: Request, response: Response, next: NextFunction) {
      handler(request, response, (error?: unknown) => {
        const fail = async (cause: unknown) => {
          if (cleanup) await removeStoredFiles(getUploadedFiles(request));
          next(isAppError(cause) ? cause : (mapMulterError(cause, limits) ?? cause));
        };

        if (error) return void fail(error);

        Promise.resolve()
          .then(() => check?.(request))
          .then(() => validateStored(request))
          .then(() => next(), fail);
      });
    };
  }

  return {
    multer: instance,
    single: (field, opts = {}) =>
      compose(instance.single(field), (request) => {
        if (opts.required && !request.file) throw new MissingFileError({ field: safeField(field) });
      }),
    array: (field, maxCount, opts = {}) =>
      compose(instance.array(field, maxCount ?? limits.files), (request) => {
        if (opts.required && getUploadedFiles(request).length === 0) throw new MissingFileError({ field: safeField(field) });
      }),
    fields: (fields, opts = {}) =>
      compose(instance.fields(fields.map((f) => ({ name: f.name, maxCount: f.maxCount ?? limits.files }))), (request) => {
        const required = opts.required === true ? fields.map((f) => f.name) : opts.required || [];
        const received = (request.files && !Array.isArray(request.files) ? request.files : {}) as Record<string, unknown[]>;
        for (const name of required) {
          if (!received[name]?.length) throw new MissingFileError({ field: safeField(name) });
        }
      }),
    none: () => compose(instance.none()),
  };
}

export interface DiskStorageOptions {
  /** Directory for stored files (created if missing), or a function choosing one. Never derive it from user input. */
  destination: string | ((request: Request, file: UploadedFile) => string);
  /**
   * Final extension policy. By default the extension of the original name is kept only if it is 1-10
   * alphanumerics; pass a function to force a value (for example from the verified MIME type).
   */
  extension?: (file: UploadedFile) => string;
}

/**
 * Disk storage with generated, unguessable file names (`<uuid><.ext>`). The client-supplied name is never used
 * as a path, so path traversal and overwrite attacks via the file name are not possible. Keep the original
 * name in your database if you need it, after {@link sanitizeFilename}.
 */
export function createDiskStorage(options: DiskStorageOptions): StorageEngine {
  return multer.diskStorage({
    destination: typeof options.destination === "string"
      ? options.destination
      : (request, file, callback) => {
          try {
            callback(null, (options.destination as (r: Request, f: UploadedFile) => string)(request, file));
          } catch (error) {
            callback(error as Error, "");
          }
        },
    filename(_request, file, callback) {
      const raw = options.extension ? options.extension(file as UploadedFile) : extname(file.originalname);
      const extension = /^\.[A-Za-z0-9]{1,10}$/.test(raw) ? raw.toLowerCase() : "";
      callback(null, `${randomUUID()}${extension}`);
    },
  });
}

/**
 * Makes a client-supplied file name safe to store as metadata or show in UIs: strips directories, control
 * characters and leading dots, and caps the length. Do not use the result as an unchecked storage path.
 */
export function sanitizeFilename(name: string, maxLength = 100): string {
  const base = name.replace(/\\/g, "/").split("/").pop() ?? "";
  // eslint-disable-next-line no-control-regex
  const cleaned = base.replace(/[\u0000-\u001f\u007f<>:"|?*]/g, "").replace(/^\.+/, "").trim();
  return (cleaned || "file").slice(0, maxLength);
}
