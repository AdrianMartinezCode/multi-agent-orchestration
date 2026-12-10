% The feedback agent reads and proposes; it never edits code, and hands a
% change to the system only to the agents that build it (ADR 0126).
restrict(tool(_, edit(_, _)), deny, no_code).
restrict(create_task(To, _), deny, builders_only) :-
    \+ memberchk(To, [debugger, lead]).
