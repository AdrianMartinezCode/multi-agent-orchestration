% Turns of a thread (ADR 0035, 0067). turn_limit/1 reads max_thread_turns
% from rules/core/limits.pl.
:- discontiguous feature_rule/5.

% A task that spent its budget runs no more turns (ADR 0067).
feature_rule(turns, _, turn, deny, 'task_budget/1') :-
    task_over_budget, !.
feature_rule(turns, _, turn, D, 'turn_limit/1') :- !,
    (   thread_turns(T), max_thread_turns(Max), T < Max
    ->  D = allow
    ;   D = deny
    ).
