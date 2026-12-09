% The UX evaluator writes only its reports and captures under runs/ in its
% worktree, and hands no work on; its subagents' calls reach the gate as
% the evaluator's (ADR 0100).
restrict(tool(_, edit(Path, Dir)), deny, runs_only) :-
    \+ ( Dir \== none, atom_concat(Dir, '/runs', Runs), inside(Runs, Path) ).
restrict(create_task(_, _), deny, no_delegation).
