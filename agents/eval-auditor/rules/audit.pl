% The eval auditor reads and answers: it edits no file and hands no task to
% anyone (ADR 0162 §6, ADR 0100). It never reads a held-out case either:
% eval_holdout/1 denies every agent that (ADR 0167).
uses(no_edit(no_edits)).
uses(no_delegation).
