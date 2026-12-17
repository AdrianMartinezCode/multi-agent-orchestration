% The UX evaluator writes only its reports and captures under runs/ in its
% worktree, and hands no work on. Its subagents' calls reach the gate as
% the evaluator's (ADR 0100).
uses(edit_only(runs_only, ['/runs'])).
uses(no_delegation).
