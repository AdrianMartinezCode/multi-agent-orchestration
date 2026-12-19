% Eval runs (ADR 0162): the suite runner acts as the caller `evals:<run>`.
% A case's `run:` check is gated as eval_check(Target, Cmd) and allowed only
% for a simple command on the verifier's Bash list, so a case, a plugin's
% included, cannot run anything else. Nothing offers the action to an agent;
% an agent naming it is denied. Eval callers also hand tasks to any agent and
% name their trial folders, see rules/features/tasks.pl.
:- discontiguous feature_rule/5.

feature_rule(evals, Agent, eval_check(_, Cmd), D, 'eval_check/2') :- !,
    (   eval_caller(Agent), \+ compound_shell(Cmd), bash_ok(verifier, Cmd)
    ->  D = allow
    ;   D = deny
    ).

% The judge (ADR 0162): only an agent with judges_evals reads an item. Its own
% rules file leaves it nothing else to call.
feature_rule(evals, Agent, get_eval_item(_), D, 'get_eval_item/1') :- !,
    ( judges_evals(Agent) -> D = allow ; D = deny ).

% The caller of a run: `evals:` and the run id. Agent ids never hold a colon.
eval_caller(Agent) :- sub_atom(Agent, 0, _, _, 'evals:').
