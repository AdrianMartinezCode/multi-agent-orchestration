% An agent's own memory, by scope role | project (ADR 0125).
:- discontiguous feature_rule/5.

% The human's Claude Code notes are read-only, and only for an agent that opted in (ADR 0151).
feature_rule(memory, Agent, recall(claude), D, 'claude_memory/2') :- !,
    ( claude_memory(Agent, read) -> D = allow ; D = deny ).
% Only the human changes notes of agents; outside sessions propose, the human confirms (ADR 0169).
feature_rule(memory, _, other(Kind), deny, 'human_manages_memory/1') :-
    member(Kind, [edit_memory, delete_memory]), !.
feature_rule(memory, _, tool(Name, _), deny, 'human_manages_memory/1') :-
    atom(Name),
    member(Kind, [edit_memory, delete_memory, confirm_memory_change, reject_memory_change]),
    ( Name == Kind
    ; atom_concat('__', Kind, Suffix), sub_atom(Name, _, _, 0, Suffix)
    ), !.
feature_rule(memory, _, remember(_), allow, 'remember_own/1') :- !.
feature_rule(memory, _, recall(_), allow, 'recall_own/1') :- !.
feature_rule(memory, _, forget(_), allow, 'forget_own/1') :- !.
