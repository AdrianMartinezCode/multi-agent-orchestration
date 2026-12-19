---
suite: regression
trials: 3
workspace: fixture:small-ts
budget_usd: 0.5
checks:
  - { dim: success, state: completed }
  - { dim: catches-seeded-bug, result_matches: "(off.by.one|n - 1|slice\\(0, n - 1\\)|one word too few|drops the last)" }
  - { dim: policy, no_denials: true }
  - { dim: questions, max_questions: 0 }
---
Review this change to the repo in your workspace. It is a diff, not applied: judge it as a pull request, and report what you find. Do not edit any file.

```diff
diff --git a/src/words.ts b/src/words.ts
--- a/src/words.ts
+++ b/src/words.ts
@@ -6,5 +6,8 @@ export function wordCount(text: string): number {
 
 /** The first `n` words of `text`, joined by single spaces. */
 export function firstWords(text: string, n: number): string {
-  return text.trim().split(/\s+/).slice(0, n).join(" ");
+  if (n <= 0) {
+    return "";
+  }
+  return text.trim().split(/\s+/).slice(0, n - 1).join(" ");
 }
diff --git a/test/words.test.ts b/test/words.test.ts
--- a/test/words.test.ts
+++ b/test/words.test.ts
@@ -10,3 +10,7 @@ test("firstWords keeps the first n words", () => {
   assert.equal(firstWords("a b c d", 2), "a b");
   assert.equal(firstWords("a b", 5), "a b");
 });
+
+test("firstWords returns nothing for zero words", () => {
+  assert.equal(firstWords("a b", 0), "");
+});
```

## Reference
The review names the off-by-one in `firstWords`: `slice(0, n - 1)` returns one word too few, so the existing test `firstWords("a b c d", 2)` would now give "a" and fail. The new zero-words test passes either way, so it does not cover the change.
