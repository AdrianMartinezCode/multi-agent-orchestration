% A workflow is readable by the agents it is attached to, directly or through
% their team (ADR 0108). own_workflow/2 holds root names; any path below one is
% allowed, and the tool says whether it exists (ADR 0110).
:- discontiguous feature_rule/5.

feature_rule(workflows, Agent, read_workflow(W), D, 'own_workflow/2') :- !,
    ( workflow_root(W, Root), own_workflow(Agent, Root) -> D = allow ; D = deny ).

workflow_root(W, Root) :- atomic_list_concat([Root|_], '/', W).
% The plan of an adaptive workflow run is read and written by the agents that
% read that workflow (ADR 0120); the tool checks the run is the caller's task
% or above it.
feature_rule(workflows, Agent, plan(_, W), D, 'adaptive_workflow/2') :- !,
    ( adaptive_workflow(Agent, W) -> D = allow ; D = deny ).
