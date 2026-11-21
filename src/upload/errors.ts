import { AppError } from "../errors/app-error";
import type { AppErrorExtras } from "../errors/app-error";

type Extras = Omit<AppErrorExtras<UploadErrorDetails>, "details" | "isOperational">;

/** Client-safe details. Never contains filesystem paths or file contents. */
export interface UploadErrorDetails {
  /** Form field name (truncated). */
  field?: string;
  /** Configured limit, when applicable (bytes, or count). */
  limit?: number;
  /** Rejected reason category. */
  reason?: "mime-type" | "extension" | "signature" | "custom";
}

/** Truncate attacker-controlled strings before echoing them back. */
export const safeField = (field: unknown): string | undefined =>
  typeof field === "string" ? field.slice(0, 100) : undefined;

/** Base class for every upload error. */
export class UploadError extends AppError<UploadErrorDetails> {
  constructor(message = "The file upload failed", details?: UploadErrorDetails, extras: Extras = {}, statusCode = 400) {
    super(message, statusCode, { code: "UPLOAD_FAILED", ...extras, details });
  }
}

export class FileTooLargeError extends UploadError {
  constructor(details?: UploadErrorDetails, extras: Extras = {}) {
    super("The uploaded file is too large", details, { code: "FILE_TOO_LARGE", ...extras }, 413);
  }
}

export class TooManyFilesError extends UploadError {
  constructor(details?: UploadErrorDetails, extras: Extras = {}) {
    super("Too many files were uploaded", details, { code: "TOO_MANY_FILES", ...extras }, 400);
  }
}

export class UnexpectedFileFieldError extends UploadError {
  constructor(details?: UploadErrorDetails, extras: Extras = {}) {
    super("Unexpected file field", details, { code: "UNEXPECTED_FILE_FIELD", ...extras }, 400);
  }
}

export class InvalidFileTypeError extends UploadError {
  constructor(details?: UploadErrorDetails, extras: Extras = {}) {
    super("This file type is not allowed", details, { code: "INVALID_FILE_TYPE", ...extras }, 415);
  }
}

export class MissingFileError extends UploadError {
  constructor(details?: UploadErrorDetails, extras: Extras = {}) {
    super("A file is required", details, { code: "MISSING_FILE", ...extras }, 400);
  }
}
