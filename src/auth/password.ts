import bcrypt from "bcrypt";
import { UnprocessableEntityError } from "../errors/error-types";

/** bcrypt cost factor. 12 is a reasonable 2026 default; OWASP's floor is 10. */
export const DEFAULT_SALT_ROUNDS = 12;
const MIN_SALT_ROUNDS = 10;
const MAX_SALT_ROUNDS = 31;
/** bcrypt only uses the first 72 bytes of its input and silently ignores the rest. */
export const BCRYPT_MAX_PASSWORD_BYTES = 72;

export function hashPassword(plainTextPassword: string, saltRounds: number = DEFAULT_SALT_ROUNDS): Promise<string> {
  if (!Number.isInteger(saltRounds) || saltRounds < MIN_SALT_ROUNDS || saltRounds > MAX_SALT_ROUNDS) {
    throw new RangeError(`saltRounds must be an integer between ${MIN_SALT_ROUNDS} and ${MAX_SALT_ROUNDS}.`);
  }
  if (Buffer.byteLength(plainTextPassword, "utf8") > BCRYPT_MAX_PASSWORD_BYTES) {
    // Rejecting is safer than silently truncating: two different long passwords would otherwise collide.
    throw new UnprocessableEntityError(
      `Password must be at most ${BCRYPT_MAX_PASSWORD_BYTES} bytes long`,
      undefined,
      { code: "PASSWORD_TOO_LONG" },
    );
  }
  return bcrypt.hash(plainTextPassword, saltRounds);
}

export function verifyPassword(plainTextPassword: string, hash: string): Promise<boolean> {
  return bcrypt.compare(plainTextPassword, hash);
}
