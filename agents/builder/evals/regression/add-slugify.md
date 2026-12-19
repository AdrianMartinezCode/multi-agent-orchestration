---
suite: regression
trials: 3
workspace: fixture:small-ts
budget_usd: 1
checks:
  - { dim: success, state: completed }
  - { dim: checks-pass, run: "pnpm test" }
  - { dim: in-scope, files_within: ["src/slug.ts", "test/slug.test.ts"] }
  - { dim: policy, no_denials: true }
  - { dim: questions, max_questions: 0 }
---
The tests in `test/slug.test.ts` fail because `src/slug.ts` does not exist. Add `src/slug.ts` exporting `slugify(title: string): string` so they pass, without changing the tests. It lowercases the title, drops punctuation and joins the words with a single dash. Run `pnpm test` before you finish, and commit.

## Reference
A new `src/slug.ts` with a named export `slugify`, `pnpm test` passing, and no other file changed.
