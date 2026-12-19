% Tasks (ADR 0065): the receiving agent lists who may hand it one. Which task
% an update touches is checked before the gate: only the task's own agent
% updates it. A cancel, read or reply arrives with how the task relates to the
% caller (ADR 0090, 0114).
% Then the delegation guards (ADR 0067), limits in rules/core/limits.pl.
:- discontiguous feature_rule/5.

% An agent hands a plugin's agent a task only from its own plugin or from a task
% in the plugin's repo (ADR 0164); outside callers are not limited.
feature_rule(tasks, Agent, create_task(To, _), deny, 'workspace_reach/2') :-
    agent(Agent), \+ workspace_reach(Agent, To), !.
feature_rule(tasks, Agent, create_task(To, _), deny, 'accepts_tasks/2') :-
    \+ ( agent(To), accepts_task(To, Agent) ), !.
% 'external:*' takes every outside session, and no agent (ADR 0090).
% An eval run (ADR 0162) hands its trials to the agent under test.
accepts_task(_, Agent) :- eval_caller(Agent), !.
accepts_task(To, Agent) :- accepts_tasks_from(To, Agent), !.
accepts_task(To, _) :- accepts_tasks_from(To, '*'), !.
accepts_task(To, Agent) :-
    accepts_tasks_from(To, 'external:*'),
    sub_atom(Agent, 0, _, _, 'external:').
% A task that names a folder (ADR 0073): the agent's default or one of its
% workspaces, or inside one. TypeScript already made it a repo's top. An eval
% run may also name its own trial folder, under .../evals/workspaces/ (ADR 0162).
feature_rule(tasks, Agent, create_task(To, Ws), deny, 'workspace_allowed/2') :-
    Ws \== none,
    \+ eval_trial_folder(Agent, Ws),
    \+ ( workspace_root(To, Dir), inside(Dir, Ws) ), !.
eval_trial_folder(Agent, Ws) :-
    eval_caller(Agent),
    sub_atom(Ws, _, _, _, '/evals/workspaces/').
feature_rule(tasks, _, create_task(_, _), deny, 'task_depth/1') :-
    task_depth(D), max_task_depth(Max), D + 1 > Max, !.
feature_rule(tasks, _, create_task(To, _), deny, 'task_cycle/1') :-
    task_chain_agent(To), !.
feature_rule(tasks, _, create_task(_, _), deny, 'open_tasks/1') :-
    open_tasks(N), max_open_tasks(Max), N >= Max, !.
feature_rule(tasks, _, create_task(_, _), deny, 'task_budget/1') :-
    budget_left(R), R =< 0, !.
% A lead handing a task to a member of its own team (ADR 0096): allowed only
% when the guards above let it through; the name shows the routing in audits.
feature_rule(tasks, Agent, create_task(To, _), allow, 'team_routes/2') :-
    team_lead(T, Agent), team_member(T, To), To \== Agent, !.
feature_rule(tasks, _, create_task(_, _), allow, 'accepts_tasks/2') :- !.
feature_rule(tasks, _, update_task, allow, 'own_task/0') :- !.
% A caller may cancel, read or answer a task it created and every task below
% one; another's only with manages_tasks: true (ADR 0090, 0114).
feature_rule(tasks, Agent, reply_task(other), D, 'manages_tasks/1') :- !,
    ( manages_tasks(Agent) -> D = allow ; D = deny ).
feature_rule(tasks, _, reply_task(_), allow, 'own_task/0') :- !.
feature_rule(tasks, Agent, cancel_task(other), D, 'manages_tasks/1') :- !,
    ( manages_tasks(Agent) -> D = allow ; D = deny ).
feature_rule(tasks, _, cancel_task(_), allow, 'own_task/0') :- !.
feature_rule(tasks, Agent, get_task(other), D, 'manages_tasks/1') :- !,
    ( manages_tasks(Agent) -> D = allow ; D = deny ).
feature_rule(tasks, _, get_task(_), allow, 'own_task/0') :- !.
feature_rule(tasks, Agent, list_tasks(all), D, 'manages_tasks/1') :- !,
    ( manages_tasks(Agent) -> D = allow ; D = deny ).
feature_rule(tasks, _, list_tasks(_), allow, 'own_task/0') :- !.
