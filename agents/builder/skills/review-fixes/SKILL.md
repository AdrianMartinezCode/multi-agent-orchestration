---
name: review-fixes
description: How to act on review findings sent back to you after a build. Judge each one against the code, fix the valid ones in the one fix round, and say why for each one you skip. Load it when a task hands you findings, a review report or a verifier's verdict to address.
---
# Fixing review findings

Why: a reviewer sees the diff, not the whole repo, and can be wrong. Doing every item blindly adds changes that break things; doing none leaves real defects. Judge each item, then act, and show the judgement.

## 1. Read all of them first

Read every finding before changing code. Items can overlap or depend on each other. If one is unclear in a way that changes what you build, end with `input-required` and the question (at most three) rather than guess; do not fix the clear ones and silently drop the rest.

## 2. Judge each finding

For each one, check it against the code, not against the reviewer's wording:

1. Open the file and line. Does the problem exist as described, on the current branch?
2. Does the failing input or the broken rule hold? Run it if you can (a test, a command).
3. Is the suggested fix right for this repo (its tier, conventions and written rules, `shared:architecture-fit`)? A correct finding can come with a wrong fix: fix the problem your way.
4. Does it touch more than the task named? An item that asks for something beyond the spec (a new layer, option or feature nobody uses) is a "no" with that reason: `git grep` for a real use first.

Each finding ends as one of: **fix**, **skip** (with a reason you can point to), or **ask**.

## 3. One fix round

Fix the valid ones together in this round, in this order: what breaks or is unsafe, then simple fixes, then larger changes. Test each fix as you go (`shared:test-driven-development`: a failing test first when the finding is a bug), run the full checks after, and commit in the repo's style. Do not use the round for other improvements; list them under "Not done".

## 4. Report

For each finding, one line: `fixed in <path:line>`, or `skipped: <reason>`, or the question. A skip names the evidence ("the caller validates it at `src/api.ts:40`", "no code calls this endpoint", "the repo's lint forbids this"). End with the checks you ran after the fixes (`shared:verification-before-completion`).

No thanks and no agreement words: state the change. If you skipped something and then find you were wrong, fix it and say so in one sentence.

Adapted from obra/superpowers skills/receiving-code-review (MIT).
