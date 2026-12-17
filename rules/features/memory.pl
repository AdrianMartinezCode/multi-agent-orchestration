% An agent's own memory, by scope role | project (ADR 0125).
:- discontiguous feature_rule/5.

% The human's Claude Code notes are read-only, and only for an agent that opted in (ADR 0151).
feature_rule(memory, Agent, recall(claude), D, 'claude_memory/2') :- !,
    ( claude_memory(Agent, read) -> D = allow ; D = deny ).
feature_rule(memory, _, remember(_), allow, 'remember_own/1') :- !.
feature_rule(memory, _, recall(_), allow, 'recall_own/1') :- !.
feature_rule(memory, _, forget(_), allow, 'forget_own/1') :- !.
