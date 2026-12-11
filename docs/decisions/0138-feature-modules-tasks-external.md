# 0138. Tasks as a feature module (sub-phase 8b: outside callers' task tools and `/api/tasks`)

- Status: accepted
- Date: 2026-12-11

## Context

ADR 0137 moved the agent task tools into `src/features/tasks/` (8a). Two task surfaces were still in core:
- the seven task tools on `/mcp/external` (`EXTERNAL_TOOLS` and a `switch` in `src/agentbus/external.ts`): `list_agents`, `create_task`, `list_tasks`, `get_task`, `watch_task`, `reply_task`, `cancel_task`;
- the six `/api/tasks…` routes in `src/server/tasks-route.ts`, next to the three `/external/*` routes.

`test/features/tasks-external-golden.json` was recorded from that code first, with `pnpm golden:record`. It has:
- the tool lists over HTTP (with and without the approvals grant) and over the stdio bridge, with the server instructions, with and without a session;
- each moved tool's result and `isError`, with the gate inputs and audit rows of each call: success, bad arguments, `denied`, `not_found`, a `create_task` that ends within `wait_seconds`, a `get_task` with a question and with `feedback_hint`, a `watch_task` that times out and one that ends, and an unknown tool;
- the notice block a session's `list_tasks` carries after its task asks a question;
- every `/api/tasks…` route with the page token (each status, the SSE stream of a finished task), and each one without a token (401).

The move leaves it unchanged, and leaves every other `*golden*.json` unchanged too.

## Decision

The tasks feature gets the `external` and `routes` slots:

```
src/features/tasks/
  external-specs.ts  the seven tool definitions, verbatim, in list order
  external.ts        the str/num checks, the seven calls, TASKS_EXTERNAL
  route.ts           the six /api/tasks routes, with their own body/STATUS/fail
src/task-limits.ts         MAX_WAIT_SECONDS, in a file with no imports
src/server/external-route.ts  the three /external/* routes (was tasks-route.ts)
```

- **List order needs no new code.** `tasks` is first in `FEATURES` and its external tools have no `offered`, so `externalTools()` (the feature tools without `offered`) lists the 7 task tools, then `give_feedback` and `list_feedback`, then core adds the notice tools and the granted tools, as before.
- **Dispatch stays in core.** `callExternalTool` still sends notice tools to `callNoticeTool` and wraps every other result in `withNotices`. `callTaskTool` keeps only the lookup in `registry.external`, with the same `unknown tool '<name>'` error.
- **`ExternalTool.call` gets an optional `signal`** (fifth parameter): `watch_task` stops waiting when the MCP request is aborted. Other features ignore it.
- **`featureTaskView(deps, caller, taskId)`** in `src/task-views.ts` merges each feature's `taskView` for `get_task`, so only core reads the registry.
- **The stdio bridge** lists `bridgeToolDefs()`: the tasks part's tools, found by its feature id, so its list stays byte-identical. It still does not show `give_feedback` and `list_feedback`, as before this change; adding them is a later, separate PR.
- **The routes set `path: "http"`** themselves; the feature loop in `createApp` passes `pollMs` to every mount when `taskPollMs` is set. Task routes now mount first in that loop; the core `/external/*` routes mount where `taskRoutes` was. No paths overlap. `/api/tasks…` keeps the page-token check (`localAccess` runs before every route, and the paths are not in `TURN_PATHS`). `/api/tasks/:id/cancel` still cancels the thread without the gate (ADR 0058).
- **Load order (ADR 0130).** The `wait` schema reads `MAX_WAIT_SECONDS` when its module loads. If `task-service.ts` loaded first, it would load the registry, then this feature, which would read the constant before `task-service` set it. So the constant lives in `src/task-limits.ts`, which imports nothing; `task-service.ts` re-exports it. `TASK_POLL_MS` and `pause` move to `src/server/sse.ts` for the feature and the `/external/*` routes to share.
- **pep-coverage is unchanged.** No moved file writes effects, and the new files do not import `features/tasks/execute.ts`.

**Stays in core:** the notice tools (`subscribe`, `unsubscribe`, `list_subscriptions`, `read_notices`) and `/external/stream`, `/external/notices`, `/external/subscriptions` (session plumbing, ADR 0118, 0124); `handleExternal` and `externalServer`; auth and `x-agentbus-session`; `task-service.ts`, `task-views.ts`, `task-feed.ts`, `notices.ts`, the store, `cancel.ts` and the watchdog.

## Consequences

- Outside callers, the stdio bridge, the page and the gate see no difference: the tool lists, results, notices, `feedback_hint`, instructions, API JSON and status codes, gate decisions and audit rows are as before.
- A later feature that adds an external tool without `offered` shows on `/mcp/external` after the task tools, but not on the stdio bridge until the bridge lists all such tools.
- 8c moves the task CLI and cleans up what is left.
