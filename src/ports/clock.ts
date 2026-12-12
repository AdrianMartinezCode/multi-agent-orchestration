/** The time source and timers, injected where code reads or waits on time (ADR 0128, 0142). */
export type Clock = {
  /** Epoch milliseconds. */
  now(): number;
  /** Resolves after `ms`; rejects with an `AbortError` if `signal` aborts first. */
  sleep(ms: number, signal?: AbortSignal): Promise<void>;
  /** Calls `fn` every `ms` until the returned stop function runs; it never keeps the process alive. */
  every(ms: number, fn: () => void): () => void;
};
