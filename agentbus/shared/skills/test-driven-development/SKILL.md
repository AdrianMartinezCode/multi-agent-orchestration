---
name: test-driven-development
description: Red, green, refactor for a feature, a behaviour change or a bug fix, with the test first and a watched failure for the right reason. Load it before writing production code, and for a bug before touching the fix.
---
# Test-driven development

Why: a test you never saw fail may test nothing. Tests written after the code verify what you remembered, not what the code should do. The test command and framework are the repo's own (`CLAUDE.md`, `AGENTS.md`, `repo_commands`); the cycle is the same in any of them.

## 1. The cycle

1. **Red.** Write one small test for one behaviour. Run it by itself (the repo's way to run one file or one test name).
2. **Check the red.** It must *fail*, not error, and fail because the behaviour is missing: read the message. A test that passes at once tests existing behaviour: fix the test. A typo, an import error or a wrong fixture is not a red: fix it and run again.
3. **Green.** Write the least code that passes. No option, parameter or helper the test does not need.
4. **Check the green.** Run the file, then the repo's full test command. A green file is not a green suite; a failure in the full run goes in your report by name, even one you did not cause.
5. **Refactor** only on green: remove duplication, improve names. Do not add behaviour. Run the suite again.
6. Next behaviour, back to 1.

Code written before its test: delete it and write the test first. Do not keep it "as reference".

## 2. A bug

Write the test that reproduces the bug first, at the seam where it happens. Run it and see it fail with the symptom you were given. Then fix. Without that failing run you do not know the test catches this bug.

If the fix is in, you can also prove the test: revert the fix, the test must fail; restore it, the test must pass.

## 3. What makes a test worth keeping

- One behaviour, named for it: "rejects an empty email", not "test1". An "and" in the name means two tests.
- It asserts what the code does, not what a mock was called with. Use the real code; fake only what you cannot run (network, clock, other services).
- Before writing it, name the change to the production code that would make it fail. If you cannot, it proves nothing.
- Test code stays in tests: no method added to a production class only for a test.
- Do not weaken, skip or delete a test to get green. A red test is information.

## 4. When it is hard

- You cannot say how to test it: write the call you wish you had, then the assertion, then build toward them.
- The setup is huge or you must mock everything: the code is too coupled. Say so, and pass the dependency in.
- Exploring first is fine. Throw the exploration away and start from the test.

## 5. Where it does not apply

Docs, config and generated files, which no test can see: say you skipped it. Existing code without tests: pin what it does now first (see `incremental-restructure` when you have it), then change it test first.

Adapted from obra/superpowers skills/test-driven-development (MIT).
