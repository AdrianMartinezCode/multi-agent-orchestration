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
