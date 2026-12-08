% Ops reads and operates tasks; it never edits code, and hands bugs only to
% the agents that fix them (ADR 0090).
restrict(tool(_, edit(_, _)), deny, no_code).
restrict(create_task(To, _), deny, fixers_only) :-
    \+ memberchk(To, [debugger, lead]).
