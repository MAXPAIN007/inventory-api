/**
 * Returns the body as a record when it is a plain JSON object that has no key
 * outside `allowed`. Returns `undefined` for anything else (an array, `null`, a
 * primitive, or an object with an unknown field). Every JSON body endpoint
 * answers `400 invalid_request` for `undefined`.
 */
export function asRecord(
  body: unknown,
  allowed: readonly string[],
): Record<string, unknown> | undefined {
  if (typeof body !== "object" || body === null || Array.isArray(body)) return undefined;
  const record = body as Record<string, unknown>;
  return Object.keys(record).every((key) => allowed.includes(key)) ? record : undefined;
}
