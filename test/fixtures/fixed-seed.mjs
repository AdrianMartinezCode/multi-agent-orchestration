// Preloaded (`tsx --import`) when test/features/store-golden.test.ts seeds the
// demo database. The seed writes many rows in the same millisecond, and the
// store orders them by time with random ids as the tie-break, so two seeds
// list the same rows in different orders. Here `new Date()` and `Date.now()`
// each advance one millisecond and the ids come from a counter: every row has
// its own time and the seed is the same every time. The test masks times and
// ids anyway, so a changed number of calls does not change the golden.
import crypto from "node:crypto";
import { syncBuiltinESMExports } from "node:module";

const START = Date.parse("2026-12-01T10:00:00.000Z");
const RealDate = Date;
let ticks = 0;

class SteppedDate extends RealDate {
  constructor(...args) {
    if (args.length === 0) super(START + ticks++);
    else super(...args);
  }

  static now() {
    return START + ticks++;
  }
}
globalThis.Date = SteppedDate;

let counter = 0;
crypto.randomBytes = (size) => {
  counter += 1;
  const bytes = Buffer.alloc(size);
  for (let i = 0; i < size; i++) {
    bytes[i] = (counter >>> (8 * (i % 4))) & 0xff;
    if (i >= 4) bytes[i] ^= i;
  }
  return bytes;
};
crypto.randomUUID = () => {
  counter += 1;
  const tail = counter.toString(16).padStart(12, "0");
  return `00000000-0000-4000-8000-${tail}`;
};
syncBuiltinESMExports();
