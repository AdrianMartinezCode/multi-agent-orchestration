% The eval designer writes cases and rubrics, so it edits only agentbus/evals,
% agentbus/agents/<id>/evals and agentbus/teams/<id>/evals of its workspace. edit_only takes
% whole folders and no wildcard, so the two per-id folders are matched here
% (ADR 0162 §6). It never reads a held-out case: eval_holdout/1 denies every
% agent that (ADR 0167). It hands no task to anyone, and its commits run the
% repo's hooks (ADR 0190).
uses(no_delegation).
uses(no_verify_skip).
restrict(tool(_, edit(Path, Dir)), deny, eval_paths_only) :-
    once(( opened_in(Path, Dir, P, D),
           \+ designer_may_edit(D, P) )).

designer_may_edit(Dir, Path) :-
    Dir \== none,
    atom_concat(Dir, '/agentbus/evals', Area),
    inside(Area, Path).
designer_may_edit(Dir, Path) :-
    Dir \== none,
    member(Top, ['/agentbus/agents', '/agentbus/teams']),
    atom_concat(Dir, Top, Base),
    atom_concat(Base, '/', Prefix),
    atom_concat(Prefix, Rest, Path),
    atomic_list_concat([_, evals|_], '/', Rest).
