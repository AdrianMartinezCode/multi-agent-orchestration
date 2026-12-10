/** The time source, injected where tests need to pin it (ADR 0128). */
export type Clock = { now(): number };

export const systemClock: Clock = { now: () => Date.now() };
