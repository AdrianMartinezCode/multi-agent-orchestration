---
name: build
description: The builder writes tests first, then the change, from the approved spec
agent: builder
next: [review]
order: 2
---
Task `builder` with the whole approved spec, unchanged. Its result names the branch and the check output; keep both for the review.
