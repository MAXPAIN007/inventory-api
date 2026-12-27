import { describe, expect, it } from "vitest";
import { createConcurrencyLimiter, ServerBusyError } from "../src/auth/concurrency.js";

/** A task that stays running until `finish` is called. */
function gate() {
  let finish!: (value?: string) => void;
  let fail!: (err: Error) => void;
  const done = new Promise<string>((resolve, reject) => {
    finish = (value = "ok") => resolve(value);
    fail = reject;
  });
  return { done, finish, fail };
}

const tick = () => new Promise((resolve) => setImmediate(resolve));

describe("concurrency limiter", () => {
  it("runs at most maxConcurrent tasks at once and the rest in order", async () => {
    const limiter = createConcurrencyLimiter(2, 10);
    const gates = Array.from({ length: 5 }, () => gate());
    let running = 0;
    let peak = 0;
    const order: number[] = [];
    const results = gates.map((g, i) =>
      limiter.run(async () => {
        order.push(i);
        running++;
        peak = Math.max(peak, running);
        const value = await g.done;
        running--;
        return value;
      }),
    );
    await tick();
    expect(order).toEqual([0, 1]);
    gates[0]!.finish();
    await tick();
    expect(order).toEqual([0, 1, 2]);
    for (const g of gates) g.finish();
    await expect(Promise.all(results)).resolves.toEqual(Array(5).fill("ok"));
    expect(order).toEqual([0, 1, 2, 3, 4]);
    expect(peak).toBe(2);
  });

  it("accepts exactly maxQueued waiting tasks and refuses the next with ServerBusyError", async () => {
    const limiter = createConcurrencyLimiter(1, 2);
    const gates = Array.from({ length: 3 }, () => gate());
    const accepted = gates.map((g) => limiter.run(() => g.done)); // 1 running + 2 queued
    await expect(limiter.run(async () => "x")).rejects.toBeInstanceOf(ServerBusyError);
    for (const g of gates) g.finish();
    await Promise.all(accepted);
  });

  it("accepts new tasks again once the queue has drained", async () => {
    const limiter = createConcurrencyLimiter(1, 0);
    const g = gate();
    const first = limiter.run(() => g.done);
    await expect(limiter.run(async () => "x")).rejects.toBeInstanceOf(ServerBusyError);
    g.finish();
    await first;
    await expect(limiter.run(async () => "x")).resolves.toBe("x");
  });

  it("frees the slot when a task fails, and passes the error on", async () => {
    const limiter = createConcurrencyLimiter(1, 5);
    const g = gate();
    const failing = limiter.run(() => g.done);
    const next = limiter.run(async () => "after");
    g.fail(new Error("boom"));
    await expect(failing).rejects.toThrow("boom");
    await expect(next).resolves.toBe("after");
  });

  it("frees the slot when a task throws synchronously", async () => {
    const limiter = createConcurrencyLimiter(1, 5);
    await expect(
      limiter.run(() => {
        throw new Error("sync boom");
      }),
    ).rejects.toThrow("sync boom");
    await expect(limiter.run(async () => "after")).resolves.toBe("after");
  });
});
