import { scrypt } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ServerBusyError } from "../src/auth/concurrency.js";
import {
  dummyHashFor,
  hashPassword,
  MAX_CONCURRENT_SCRYPT,
  MAX_QUEUED_SCRYPT,
  verifyPassword,
} from "../src/auth/passwords.js";

// Every scrypt call waits until the test finishes it, so the tests control how
// many are running. Nothing is hashed for real.
type Callback = (err: Error | null, key: Buffer) => void;
const pending: Callback[] = [];

vi.mock("node:crypto", async (importOriginal) => {
  const original = await importOriginal<typeof import("node:crypto")>();
  return {
    ...original,
    scrypt: vi.fn((_pw: unknown, _salt: unknown, _len: unknown, _opts: unknown, cb: Callback) => {
      pending.push(cb);
    }),
  };
});

const tick = () => new Promise((resolve) => setImmediate(resolve));
const KEY = Buffer.alloc(64);

/** Finishes the scrypt calls that are running now, and lets the queue move on. */
async function finishRunning(): Promise<void> {
  for (const cb of pending.splice(0)) cb(null, KEY);
  await tick();
}

beforeEach(() => {
  pending.length = 0;
  vi.mocked(scrypt).mockClear();
});

describe("production scrypt limit", () => {
  it("is 2 at once and 64 waiting", () => {
    expect([MAX_CONCURRENT_SCRYPT, MAX_QUEUED_SCRYPT]).toEqual([2, 64]);
  });

  it("starts exactly 2 operations, queues 64 more, and refuses the next one", async () => {
    const dummy = dummyHashFor();
    const accepted = Array.from({ length: MAX_CONCURRENT_SCRYPT + MAX_QUEUED_SCRYPT }, () =>
      verifyPassword("some password to try", dummy),
    );
    await tick();
    expect(vi.mocked(scrypt)).toHaveBeenCalledTimes(MAX_CONCURRENT_SCRYPT);

    // The 67th request is refused at once, with the error the handler maps to 503.
    await expect(verifyPassword("one too many", dummy)).rejects.toBeInstanceOf(ServerBusyError);
    await expect(hashPassword("one too many", { N: 16, r: 1, p: 1 })).rejects.toBeInstanceOf(
      ServerBusyError,
    );
    expect(vi.mocked(scrypt)).toHaveBeenCalledTimes(MAX_CONCURRENT_SCRYPT);

    // Finishing work moves the queue forward, two at a time, until all 66 are done.
    let finished = 0;
    for (let round = 0; round < MAX_CONCURRENT_SCRYPT + MAX_QUEUED_SCRYPT; round++) {
      if (pending.length === 0) break;
      expect(pending.length).toBeLessThanOrEqual(MAX_CONCURRENT_SCRYPT);
      finished += pending.length;
      await finishRunning();
    }
    expect(finished).toBe(MAX_CONCURRENT_SCRYPT + MAX_QUEUED_SCRYPT);
    await expect(Promise.all(accepted)).resolves.toHaveLength(MAX_CONCURRENT_SCRYPT + MAX_QUEUED_SCRYPT);
  });

  it("accepts new work again once the queue has drained", async () => {
    const dummy = dummyHashFor();
    const first = Array.from({ length: MAX_CONCURRENT_SCRYPT + MAX_QUEUED_SCRYPT }, () =>
      verifyPassword("x", dummy),
    );
    await tick();
    while (pending.length > 0) await finishRunning();
    await Promise.all(first);

    const next = verifyPassword("x", dummy);
    await tick();
    expect(pending).toHaveLength(1);
    await finishRunning();
    await expect(next).resolves.toBe(false);
  });

  it("lets verifyPassword report the busy error and not a wrong password", async () => {
    const dummy = dummyHashFor();
    for (let i = 0; i < MAX_CONCURRENT_SCRYPT + MAX_QUEUED_SCRYPT; i++) void verifyPassword("x", dummy).catch(() => {});
    await tick();
    const result = await verifyPassword("x", dummy).then(
      (value) => ({ value }),
      (error: unknown) => ({ error }),
    );
    expect(result).toHaveProperty("error");
    expect((result as { error: unknown }).error).toBeInstanceOf(ServerBusyError);
    while (pending.length > 0) await finishRunning();
  });
});
