% The architect writes only its spec, under runs/ in its worktree, and asks
% only the scout and the researcher (ADR 0086).
restrict(tool(_, edit(Path, Dir)), deny, spec_only) :-
    \+ ( Dir \== none, atom_concat(Dir, '/runs', Runs), inside(Runs, Path) ).
restrict(create_task(To, _), deny, asks_scout_or_researcher) :-
    \+ memberchk(To, [scout, researcher]).
