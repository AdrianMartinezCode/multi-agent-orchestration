% The UI designer writes only its design, mockup and captures under runs/
% in its worktree, and hands no work on (ADR 0100).
restrict(tool(_, edit(Path, Dir)), deny, runs_only) :-
    \+ ( Dir \== none, atom_concat(Dir, '/runs', Runs), inside(Runs, Path) ).
restrict(create_task(_, _), deny, no_delegation).
