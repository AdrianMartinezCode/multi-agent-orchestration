# 0196. A hidden page closes its event streams

- Status: accepted
- Date: 2026-12-26

## Context

A browser allows six connections per host over HTTP/1.1. A tab on an open task holds two server-sent event streams for good (`/api/events` and the task's own), so three such tabs leave none for a request: sends hang and new tabs do not load, while the footer still says "Live".

## Decision

- Every stream the page opens goes through `openStream` (`web/src/events.ts`). While the document is hidden the stream is closed; when it is shown a new one is opened.
- What was missed is loaded on return: the shared state once the new `/api/events` stream is open, and the task panel refetches its task and asks its stream for events after the last one it has.
- The footer says "Live" only when every stream the page wants is open. A closed or waiting stream shows as connecting.
- A reloaded log drops the "thinking" row of a message that has already ended, since its `turn_finished` may have been sent while the stream was closed.

## Consequences

- Any number of hidden tabs cost no connection. Three or more windows on open tasks, all visible at once, can still use all six: requests then wait while the footer says "Live", because the streams themselves are open.
- A hidden tab does not update until it is shown, and coming back to it costs one full reload of the page's data.
- A turn still running on return keeps its "thinking" row only if the page already had it; live tool rows sent while hidden are not replayed (`/api/events` has no resume).
- Serving over HTTP/2, or one shared stream per browser (a SharedWorker), would remove the limit and was not needed for this.
