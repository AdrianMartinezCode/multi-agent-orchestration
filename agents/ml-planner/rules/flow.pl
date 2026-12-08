% The ML planner hands each step to the ML agents, the reviewer or the
% researcher, and writes only its plan under runs/ (ADR 0087).
restrict(create_task(To, _), deny, ml_agents_only) :-
    \+ memberchk(To, ['data-generator', 'data-curator', 'ml-engineer',
                      'model-evaluator', reviewer, researcher]).
restrict(tool(_, edit(Path, Dir)), deny, plan_only) :-
    \+ ( Dir \== none, atom_concat(Dir, '/runs', Runs), inside(Runs, Path) ).
