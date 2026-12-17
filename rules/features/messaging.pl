% Messages between agents (ADR 0033, 0035). hop_limit/1 reads max_hops from
% rules/core/limits.pl (ADR 0035).
:- discontiguous feature_rule/5.

feature_rule(messaging, _, send(_), deny, 'hop_limit/1') :-
    thread_hops(H), max_hops(Max), H + 1 > Max, !.
feature_rule(messaging, Agent, send(To), D, 'can_message/2') :- !,
    ( can_message(Agent, To) -> D = allow ; D = deny ).
