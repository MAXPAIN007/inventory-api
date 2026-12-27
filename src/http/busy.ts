import { ServerBusyError } from "../auth/concurrency.js";

/**
 * True for a temporary refusal that changed nothing and may be repeated: the
 * queue for password hashing is full, or SQLite could not take its lock in time
 * (`SQLITE_BUSY` and its variants). Every other error is not temporary.
 */
export function isBusyError(err: unknown): boolean {
  if (err instanceof ServerBusyError) return true;
  const code = (err as { code?: unknown } | null)?.code;
  return typeof code === "string" && (code === "SQLITE_BUSY" || code.startsWith("SQLITE_BUSY_"));
}
