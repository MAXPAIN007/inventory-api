/**
 * Parses an id taken from a path. Returns the id when `raw` is made only of
 * decimal digits and is a safe integer, and `undefined` otherwise. Routes
 * answer `404 not_found` for `undefined`. It does not check that the id exists:
 * `0` is returned as `0` and finds no row.
 */
export function parseId(raw: unknown): number | undefined {
  const text = String(raw);
  if (!/^\d+$/.test(text)) return undefined;
  const id = Number(text);
  return Number.isSafeInteger(id) ? id : undefined;
}
