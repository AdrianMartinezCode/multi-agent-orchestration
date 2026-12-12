// A Clock for tests: the real timers, with `now` pinned to a function.
import { systemClock } from "../src/adapters/system/clock.ts";
import type { Clock } from "../src/ports/clock.ts";

export { systemClock };

/** `now` reads `at()`; sleeping and intervals are the real ones. */
export const testClock = (at: () => number = Date.now): Clock => ({
  ...systemClock,
  now: at,
});
