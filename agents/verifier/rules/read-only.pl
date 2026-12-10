% The verifier never changes what it checks and hands no work on (ADR 0119).
restrict(tool(_, edit(_, _)), deny, read_only).
restrict(create_task(_, _), deny, no_delegation).
