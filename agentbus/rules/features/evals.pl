% Eval runs (ADR 0162): the suite runner acts as the caller `evals:<run>`.
% A case's `run:` check is gated as eval_check(Target, Cmd) and allowed only
% for a simple command on the verifier's Bash list, with no words the shell
% would rewrite and no git option that writes or runs (ADR 0190), so a case, a
% plugin's included, cannot run anything else. Nothing offers the action to an agent;
% an agent naming it is denied. Eval callers also hand tasks to any agent and
% name their trial folders, see rules/features/tasks.pl.
:- discontiguous feature_rule/5.

feature_rule(evals, Agent, eval_check(_, Cmd), D, 'eval_check/2') :- !,
    (   eval_caller(Agent), \+ compound_shell(Cmd), \+ shell_rewrite(Cmd),
        shell_words(Cmd, Words), \+ git_writes_or_runs(Words),
        \+ ( Words = [git|_], option_wildcard(Cmd) ),
        bash_ok(verifier, Cmd)
    ->  D = allow
    ;   D = deny
    ).

% The judge (ADR 0162): only an agent with judges_evals reads an item. Its own
% rules file leaves it nothing else to call.
feature_rule(evals, Agent, get_eval_item(_), D, 'get_eval_item/1') :- !,
    ( judges_evals(Agent) -> D = allow ; D = deny ).

% The labeller (L2): only an agent with labels_evals reads an item blind and
% answers it.
feature_rule(evals, Agent, get_label_item(_), D, 'get_label_item/1') :- !,
    ( labels_evals(Agent) -> D = allow ; D = deny ).
feature_rule(evals, Agent, submit_label(_), D, 'submit_label/1') :- !,
    ( labels_evals(Agent) -> D = allow ; D = deny ).

% The evals team (ADR 0162 §6): the gate decides by the agent's runs_evals role.
% Findings are the designer's and the lead's; every role reads; only the lead
% starts and concludes runs; eval_read(task) is get_task_trace, a task of any
% requester (a held-out run's tasks are refused by the tool); eval_read(sample) is
% sample_tasks, task ids of a target weighted to failures, read-only
% and for the same roles; eval_read(queue) is list_label_queue, the judged items
% waiting for the human's label, read-only for the same roles (an agent with no runs_evals role is denied). propose_change asks once for the whole
% batch when it holds a proposal, and is allowed when it holds case changes alone,
% which change no agent (ADR 0200) and which a task for ops lands on main, unasked
% by the human's standing decision of 2026-12-27 (ADR 0201); in a tainted thread
% it asks, risky/1 in core/gate.pl. Its term holds the owning leads as JSON and a
% hash of the payload, so a grant covers exactly that batch. Each lead must be a
% team lead, or ops.
feature_rule(evals, Agent, record_finding(_), D, 'record_finding/1') :- !,
    ( eval_role(Agent, R), memberchk(R, [designer, lead]) -> D = allow ; D = deny ).
feature_rule(evals, Agent, eval_read(_), D, 'eval_read/1') :- !,
    ( eval_role(Agent, _) -> D = allow ; D = deny ).
feature_rule(evals, Agent, run_eval(_, _), D, 'run_eval/2') :- !,
    ( eval_role(Agent, lead) -> D = allow ; D = deny ).
% cancel_eval_run stops a run; the tool itself checks that the caller started it.
feature_rule(evals, Agent, cancel_eval_run(_), D, 'cancel_eval_run/1') :- !,
    ( eval_role(Agent, lead) -> D = allow ; D = deny ).
feature_rule(evals, Agent, conclude_run(_), D, 'conclude_run/1') :- !,
    ( eval_role(Agent, lead) -> D = allow ; D = deny ).
% Reports: eval_read(reports) is list_reports, read-only for every role. close_report
% gives a report its verdict and is the lead's. report_behaviour is the tool an agent
% files a report with: anyone but a judge and an eval run (which never report).
feature_rule(evals, Agent, close_report(_), D, 'close_report/1') :- !,
    ( eval_role(Agent, lead) -> D = allow ; D = deny ).
feature_rule(evals, Agent, report_behaviour(_), D, 'report_behaviour/1') :- !,
    (   ( judges_evals(Agent) ; eval_caller(Agent) )
    ->  D = deny
    ;   D = allow
    ).
feature_rule(evals, Agent, propose_change(LeadsJson, Hash), D, 'propose_change/2') :- !,
    (   eval_role(Agent, lead), atom_length(Hash, HashLen), HashLen > 0,
        proposal_leads(LeadsJson, Leads),
        forall(member(L, Leads), owning_lead(_, L))
    ->  ( Leads == [] -> D = allow ; D = ask )
    ;   D = deny
    ).

% A batch of case changes alone has no leads: its term holds [] and the hash.
proposal_leads(Json, []) :- atom_string(Json, "[]"), !.
proposal_leads(Json, Leads) :- leads_of(Json, Leads), Leads \== [].

eval_role(Agent, Role) :- runs_evals(Agent, Role).

% The leads of a propose_change term: a JSON list of agent ids, like ["lead","ops"].
leads_of(Json, Leads) :-
    split_string(Json, ",", "[]\" ", Parts),
    Parts \== [""],
    maplist(lead_atom, Parts, Leads).

lead_atom(S, A) :- atom_string(A, S).

% owning_lead(Target, Lead): the lead of the team Target is in, the lead of
% team:T, else ops. With Target unbound it lists every lead there can be.
owning_lead(Target, Lead) :- team_member(T, Target), team_lead(T, Lead).
owning_lead(Target, Lead) :- team_lead(T, Lead), atom_concat('team:', T, Target).
owning_lead(_, ops).

% The caller of a run: `evals:` and the run id. Agent ids never hold a colon.
eval_caller(Agent) :- sub_atom(Agent, 0, _, _, 'evals:').
