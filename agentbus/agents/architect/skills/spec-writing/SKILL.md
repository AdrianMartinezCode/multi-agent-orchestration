---
name: spec-writing
description: How to build a spec from a request and the code without interviewing, and how to choose the seams its tests use. Load it when you start writing the spec, after you have read the code.
---
# Spec writing

The spec is built from the request and the code, not from questions. The builder works from it alone, so it must be checkable: someone reading it can tell what is true when it is done. The sections are listed in your prompt; this skill says how to fill them.

## 1. Build it from what you have

- Synthesize the request, the repo's rules and decision records, and the code you read. Ask the caller only when the request leaves a choice that changes the design and the code does not settle it (your prompt says how); never ask what a file can answer.
- Use the project's own words (glossary, ADR titles, names in the code) in the spec, and respect the decisions in the area you touch. A spec that contradicts an accepted decision says so and proposes the superseding one.
- Say what the user or caller sees change, not only what the code does. **Goal** is that, in one or two sentences; the behaviours that matter go into **Tests**, each as given, when, then.
- Name modules, interfaces and files you read, with `path:line`: the builder acts on this spec at once, so paths are useful. Do not paste code. Inline a snippet only when it states a decision more exactly than prose can (a type shape, a state table, a schema) and trim it to that part.
- One design, not a menu. Where several approaches were possible, name the one you chose and the reason in a line; list the others only if the caller must pick.

## 2. Choose the seams for the tests

A seam is the place where a test enters the system and observes the result.

1. List the existing seams the change already passes through (a public function, a route, a CLI command, an adapter boundary), and the existing tests at them. Prefer an existing seam to a new one.
2. Use the highest seam that still shows the behaviour: test through the exported function or the route, not through the private helper under it. Test external behaviour, not how it is done inside, so the tests survive a refactoring.
3. A new seam only when no existing one can see the behaviour. Propose it at the highest point you can, with a line on why. Fewer seams across the change is better; one is ideal.
4. For each seam write the prior art: the nearest existing test of the same kind (`path`), whose style and fixtures the new tests copy. A seam with no prior art needs the setup it requires written down.
5. Cut the test list to what changes: new behaviour, each changed behaviour, and the edge the code makes easy to get wrong. Not a test per function.

## 3. Check before you finish

- Every item in **Changes** is needed by a behaviour in **Goal**, and every behaviour in **Goal** has a test in **Tests**.
- **Non-goals** names what a reader might otherwise expect, so the builder does not do it.
- The commands in **Done when** are the repo's own (from `repo_commands`), not guessed.
- A design choice a future reader will ask "why" about is marked for a decision record; see the `decision-records` skill.

Adapted from mattpocock/skills skills/engineering/to-spec (MIT).
