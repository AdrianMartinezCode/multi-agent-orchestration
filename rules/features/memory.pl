% An agent's own memory, by scope role | project (ADR 0125).
:- discontiguous feature_rule/5.

feature_rule(memory, _, remember(_), allow, 'remember_own/1') :- !.
feature_rule(memory, _, recall(_), allow, 'recall_own/1') :- !.
feature_rule(memory, _, forget(_), allow, 'forget_own/1') :- !.
