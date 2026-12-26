---
name: fix
description: The builder fixes the picked bugs in small packages, failing test first
agent: builder
next: [review]
order: 6
---
**In:** the bugs marked `picked`.

**Do:** group them into packages of bugs that share files. Send each to `builder` (brief: fix), with a branch name you choose.
- Packages that share no files start from the base commit and may run side by side.
- Packages that share files run in order: the next one starts from your own branch (`git rev-parse --abbrev-ref HEAD`) after the one before is merged in `review`.
- You assign decision-record numbers, so two branches never take the same one.
- Recordings and documents of a big change are a package of their own.

A proof branch is never merged, so tests of unpicked bugs stay out: `builder` copies the test it needs.

**Out:** one branch per package, one commit per bug.

**Limits:** packages and bugs per package, see the table.

**Go on** to `review` with each package as soon as it answers.
