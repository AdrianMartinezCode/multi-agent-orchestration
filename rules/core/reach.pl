% reachable(From, To): To can be reached from From by one or more
% can_message/2 hops. The visited list makes it terminate on cycles.

:- dynamic can_message/2.

reachable(From, To) :-
    reach(From, To, [From]).

reach(From, To, _) :-
    can_message(From, To).
reach(From, To, Seen) :-
    can_message(From, Mid),
    \+ memberchk(Mid, Seen),
    reach(Mid, To, [Mid | Seen]).

% hands_task(From, To): the gate lets From hand To a task (ADR 0104): the
% same decide/4 a create_task call meets, in no thread and no task, so
% accepts_tasks_from/2, team_routes/2 and From's own restrict/3 rules count,
% and the per-task guards (depth, open tasks, budget) do not apply yet.
hands_task(From, To) :-
    agent(To), To \== From,
    decide(From, create_task(To, none), D, _),
    D \== deny.

% workspace_reach(From, To): From may reach To; a plugin's agent only from its own
% plugin or from a task in its repo (ADR 0164). The workspace is the one of the
% task From acts in; outside a task there is none, so no plugin agent is reached.
workspace_reach(_, To)    :- \+ plugin_of(To, _), !.
workspace_reach(From, To) :- plugin_of(To, P), plugin_of(From, P), !.
workspace_reach(_, To)    :- plugin_of(To, P), plugin_repo(P, Dir),
                             acting_workspace(Ws), inside(Dir, Ws).
