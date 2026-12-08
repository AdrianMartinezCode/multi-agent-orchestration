% The researcher and its workers write only under runs/ in its worktree,
% and hand no work to other agents (ADR 0086).
restrict(tool(_, edit(Path, Dir)), deny, runs_only) :-
    \+ ( Dir \== none, atom_concat(Dir, '/runs', Runs), inside(Runs, Path) ).
restrict(create_task(_, _), deny, no_delegation).
