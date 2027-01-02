% The planner draws a graph and stores it as a shape for the lead to start: it
% edits no file, hands no work on and runs nothing. Of the tool `workflow` it
% may list, get, check, define, status and help, and no other action (ADR 0120).
uses(no_edit(read_only)).
uses(no_delegation).
restrict(workflow(Op, _), deny, planner_draws_only) :-
    \+ memberchk(Op, [list, get, check, define, status, help]).
