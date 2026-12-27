/** The work queue is full. The server answers `503` and the client may retry. */
export class ServerBusyError extends Error {
  constructor() {
    super("server is busy");
    this.name = "ServerBusyError";
  }
}

export interface ConcurrencyLimiter {
  /**
   * Runs `task` when a slot is free, in the order of arrival. Rejects at once
   * with `ServerBusyError` when `maxQueued` tasks are already waiting.
   */
  run<T>(task: () => Promise<T>): Promise<T>;
}

/** At most `maxConcurrent` tasks run at once and at most `maxQueued` wait. */
export function createConcurrencyLimiter(maxConcurrent: number, maxQueued: number): ConcurrencyLimiter {
  let running = 0;
  const waiting: Array<() => void> = [];

  function release(): void {
    const next = waiting.shift();
    if (next) next(); // hands the slot over: `running` stays the same
    else running -= 1;
  }

  return {
    async run<T>(task: () => Promise<T>): Promise<T> {
      if (running < maxConcurrent) {
        running += 1;
      } else if (waiting.length < maxQueued) {
        await new Promise<void>((resolve) => waiting.push(resolve));
      } else {
        throw new ServerBusyError();
      }
      try {
        return await task();
      } finally {
        release();
      }
    },
  };
}
