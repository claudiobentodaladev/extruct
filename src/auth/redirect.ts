/**
 * Returns `target` only if it is a same-site relative path (`/dashboard?tab=1`), otherwise `fallback`.
 * Use it for any redirect target that comes from user input (`?returnTo=`, `state`, ...) to avoid open redirects.
 * Rejects absolute URLs, protocol-relative URLs (`//evil.com`), backslash tricks and control characters.
 */
export function getSafeRedirect(target: unknown, fallback = "/"): string {
  if (typeof target !== "string" || target.length === 0 || target.length > 2048) return fallback;
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f\\]/.test(target)) return fallback;
  if (!target.startsWith("/") || target.startsWith("//")) return fallback;
  return target;
}
