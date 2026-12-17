% The planner reads and stores a plan; it edits no file, hands no work on, and
% leaves step status and approval to the lead (ADR 0120).
uses(no_edit(read_only)).
uses(no_delegation).
restrict(plan(update, _), deny, lead_records_progress).
