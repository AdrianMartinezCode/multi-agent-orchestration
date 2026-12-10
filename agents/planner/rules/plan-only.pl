% The planner reads and stores a plan; it edits no file, hands no work on, and
% leaves step status and approval to the lead (ADR 0120).
restrict(tool(_, edit(_, _)), deny, read_only).
restrict(create_task(_, _), deny, no_delegation).
restrict(plan(update, _), deny, lead_records_progress).
