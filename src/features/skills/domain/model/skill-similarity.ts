// How alike two skill descriptions are: the words they share, of all their words
// (docs/plan/skill-store/s1-store.md, "Checks on a write").

/** From this likeness on, a write is warned that two skills may be one. */
export const LIKENESS_LIMIT = 0.6;

// Words that any two descriptions share, whatever they are about. The `s` is
// what a possessive leaves.
const VERY_COMMON = new Set(
  (
    "a an and any are as at be been before but by can do does for from has " +
    "have how if in into is it its no not of on one or s so than that the " +
    "their them then there these they this those to was were what when where " +
    "which who why will with you your"
  ).split(" "),
);

const wordsOf = (text: string): Set<string> =>
  new Set(
    (text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).filter(
      (word) => !VERY_COMMON.has(word),
    ),
  );

/** From 0, no word shared, to 1, the same words. 0 when either has none. */
export function likeness(a: string, b: string): number {
  const first = wordsOf(a);
  const second = wordsOf(b);
  const shared = [...first].filter((word) => second.has(word)).length;
  const all = first.size + second.size - shared;
  return first.size === 0 || second.size === 0 ? 0 : shared / all;
}
