// Without the `u` flag the pattern works on UTF-16 code units: a surrogate that
// is not part of a high+low pair. (`String.prototype.isWellFormed` would do the
// same, but the TypeScript target library is ES2023 and does not declare it.)
const LONE_SURROGATE = /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/;

/**
 * True when a string can be stored as text without loss: it has no lone
 * surrogate (which SQLite would store as invalid UTF-8) and no NUL (which
 * truncates SQLite text functions). Valid values, including emoji, new lines
 * and surrounding spaces, pass unchanged.
 */
export function isStorableText(value: string): boolean {
  return !LONE_SURROGATE.test(value) && !value.includes("\u0000");
}
