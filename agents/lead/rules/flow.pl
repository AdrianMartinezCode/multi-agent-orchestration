% The lead hands each step to the architect, the builder or the reviewer,
% and never touches code itself (ADR 0086).
restrict(create_task(To, _), deny, flow_agents_only) :-
    \+ memberchk(To, [architect, builder, reviewer]).
restrict(tool(_, edit(_, _)), deny, no_code).
