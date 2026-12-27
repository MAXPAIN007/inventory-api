import { randomBytes, scrypt, scryptSync, timingSafeEqual } from "node:crypto";
import { createConcurrencyLimiter, ServerBusyError } from "./concurrency.js";

export interface ScryptParams {
  N: number;
  r: number;
  p: number;
}

/** OWASP Password Storage Cheat Sheet parameters. */
export const PRODUCTION_SCRYPT: ScryptParams = { N: 2 ** 17, r: 8, p: 1 };

const KEY_LENGTH = 64;
const SALT_LENGTH = 16;
// Node's default of 32 MiB is too small for N = 2^17 (it needs 128 MiB).
const MAX_MEMORY = 256 * 1024 * 1024;

/**
 * At most this many scrypt operations run at once. One production operation
 * needs about 128 MiB, so the limit bounds the memory of hashing to about
 * 256 MiB. It also leaves threads of the libuv pool (4 by default) free for
 * file and network work.
 */
export const MAX_CONCURRENT_SCRYPT = 2;
/**
 * At most this many operations wait for a free slot. A production operation
 * takes a few hundred milliseconds, so a full queue is about half a minute of
 * work. More requests than that get `503`, and memory held by waiting requests
 * stays small.
 */
export const MAX_QUEUED_SCRYPT = 64;

const scryptSlots = createConcurrencyLimiter(MAX_CONCURRENT_SCRYPT, MAX_QUEUED_SCRYPT);

function derive(password: string, salt: Buffer, params: ScryptParams): Promise<Buffer> {
  return scryptSlots.run(
    () =>
      new Promise((resolve, reject) => {
        scrypt(
          password,
          salt,
          KEY_LENGTH,
          { N: params.N, r: params.r, p: params.p, maxmem: MAX_MEMORY },
          (err, key) => (err ? reject(err) : resolve(key)),
        );
      }),
  );
}

/** Returns `scrypt$N$r$p$salt$hash`. Salt and hash are base64url. */
export async function hashPassword(
  password: string,
  params: ScryptParams = PRODUCTION_SCRYPT,
): Promise<string> {
  const salt = randomBytes(SALT_LENGTH);
  const key = await derive(password, salt, params);
  return [
    "scrypt",
    params.N,
    params.r,
    params.p,
    salt.toString("base64url"),
    key.toString("base64url"),
  ].join("$");
}

/**
 * Checks a password against a stored value, using the parameters stored in it.
 * The comparison takes constant time. A malformed stored value gives false.
 */
export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const parts = stored.split("$");
  if (parts.length !== 6 || parts[0] !== "scrypt") return false;
  const [N, r, p] = [parts[1], parts[2], parts[3]].map((v) =>
    /^\d+$/.test(v ?? "") ? Number(v) : NaN,
  ) as [number, number, number];
  const salt = Buffer.from(parts[4] ?? "", "base64url");
  const expected = Buffer.from(parts[5] ?? "", "base64url");
  if (![N, r, p].every(Number.isSafeInteger) || salt.length === 0 || expected.length === 0) {
    return false;
  }

  let actual: Buffer;
  try {
    actual = await derive(password, salt, { N, r, p });
  } catch (err) {
    // A full queue is not a wrong password: the caller must see it.
    if (err instanceof ServerBusyError) throw err;
    return false; // invalid parameters
  }
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

/**
 * A hash of a random password nobody knows, made once with the production
 * parameters. Checking against it costs the same as checking a real hash.
 */
const PRODUCTION_DUMMY_HASH =
  "scrypt$131072$8$1$Aw10absBFWeY7BFxwXU0cg$HCtRHUo9C1QVXIgqbiywfKXGYUbK9N_zDo3smQzK7EbLRjJrMknZlDdk-QFStP1StbSdUR5rBVhxmGNOFluCkA";

/**
 * The hash to check against when a username is unknown. Without an override it
 * is the fixed production value. With a (test) override it is built at once
 * with those parameters, which are cheap, so nothing runs in the background.
 */
export function dummyHashFor(params?: ScryptParams): string {
  if (!params) return PRODUCTION_DUMMY_HASH;
  const salt = randomBytes(SALT_LENGTH);
  const key = scryptSync(randomBytes(24), salt, KEY_LENGTH, {
    N: params.N,
    r: params.r,
    p: params.p,
    maxmem: MAX_MEMORY,
  });
  return ["scrypt", params.N, params.r, params.p, salt.toString("base64url"), key.toString("base64url")].join("$");
}
