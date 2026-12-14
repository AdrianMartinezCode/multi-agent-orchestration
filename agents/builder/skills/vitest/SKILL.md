---
name: vitest
description: Vitest essentials for writing and running tests (run one file, mocks, fake timers, snapshots, coverage). Load it only when the repo's tests use Vitest (a `vitest` dependency or `vitest.config.*`); for another runner follow that repo's own tests.
---
# Vitest

Applies only when the repo uses Vitest. Check `package.json` and the nearest existing test first, and copy its imports, file place and style (`shared:follow-conventions`). The API is Jest-like; this is the part a builder needs. If the repo's version differs from what is written here, trust its installed docs and tests.

## 1. Running

Use the repo's scripts; `pnpm vitest` is allowed to you. Always `run` (no watch) and name the file, or the output never ends.

```bash
pnpm vitest run test/foo.test.ts            # one file
pnpm vitest run test/foo.test.ts -t "name"  # tests whose name matches
pnpm vitest run --changed                   # tests for files changed since the last commit
pnpm vitest run --coverage                  # coverage (needs @vitest/coverage-v8 installed)
```

Run the one file while you work (the red and the green), the full test command before you finish. `-u` rewrites snapshots: only after you read the diff and it is the change you meant.

## 2. Shape

```ts
import { describe, expect, it } from 'vitest'

describe('retry', () => {
  it('stops after three attempts', async () => {
    // arrange, act, assert one behaviour
  })
})
```

`it.each([...])` for the same assertion over several inputs; `it.skip` and `it.only` never stay in a commit. `beforeEach` for per-test setup; do not share mutable state between tests.

## 3. Fakes and mocks

Prefer a hand-written fake or the real thing (an in-memory repository, a temp directory) over a mock. Mock what you cannot run: network, clock, randomness, other processes.

```ts
const fn = vi.fn()                       // a spy that records calls
fn.mockReturnValue(1)                    // fixed result
fn.mockResolvedValue({ ok: true })       // async result
fn.mockRejectedValue(new Error('down'))  // async failure
const spy = vi.spyOn(obj, 'method')      // watch a real method; spy.mockRestore() puts it back
vi.stubEnv('KEY', 'x')                   // env var; vi.unstubAllEnvs() restores
vi.stubGlobal('fetch', vi.fn())          // global; vi.unstubAllGlobals() restores
```

Module mocks: `vi.mock('./api', () => ({ get: vi.fn() }))` is hoisted to the top of the file and must be at the top level, not inside a test. `vi.mock('./m', async (orig) => ({ ...(await orig()), one: vi.fn() }))` keeps the rest of the module real. Variables used in a factory come from `vi.hoisted(() => vi.fn())`. `vi.doMock` is not hoisted and goes with a dynamic `import()` in the test.

Clean up: `vi.restoreAllMocks()` in `afterEach`, or `restoreMocks`/`unstubEnvs` in the config. A leaked mock makes the next test fail for no visible reason; a test that only asserts a mock was called tests the mock.

## 4. Time

```ts
beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

it('fires after a second', async () => {
  vi.setSystemTime(new Date('2026-01-01'))          // pin Date
  await vi.advanceTimersByTimeAsync(1000)           // run timers, awaiting promises
})
```

Never `setTimeout` a real second in a test. To wait for a condition use `await vi.waitFor(() => expect(x).toBe(1))`.

## 5. Snapshots

Use them for output that is large and stable (rendered text, generated files), not for logic. Inline (`toMatchInlineSnapshot()`) when it fits in a few lines, `toMatchSnapshot()` or `toMatchFileSnapshot(path)` when it does not. Commit the snapshot files. Pass shape matchers for volatile fields: `toMatchSnapshot({ id: expect.any(Number) })`. In CI a missing or obsolete snapshot fails the run. Never update a snapshot just to get green.

## 6. Coverage

`--coverage` shows which lines your tests do not reach; use it to find an untested branch of the code you wrote, not to chase a number. Thresholds live in the repo's config: do not lower one. Mark code as ignored only when the repo already does and with a reason.

Adapted from antfu/skills skills/vitest (MIT), shortened and reorganised for a builder.
