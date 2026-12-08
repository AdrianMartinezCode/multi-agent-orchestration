% The scout reads; it never edits files and hands no work on (ADR 0086).
restrict(tool(_, edit(_, _)), deny, read_only).
restrict(create_task(_, _), deny, no_delegation).
