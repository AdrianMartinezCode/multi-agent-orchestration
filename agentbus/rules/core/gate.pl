% The gate (ADR 0033). decide_rule(Agent, Action, Decision, Rule): the first
% feature_rule/5 that applies wins and names its rule; the features sit in
% rules/features/<feature>.pl and are tried in the order of feature_order/1.
% Rule names match the old TypeScript table (ADR 0033); hop_limit/1 and
% turn_limit/1 read rules/core/limits.pl (ADR 0035). Facts come from
% src/adapters/out/swipl/facts.ts (ADR 0032).

:- dynamic agent/1, route/2, kind/2, can_message/2, bash_prefix/2, web/1, subagents/1.
:- dynamic accepts_tasks_from/2, named_subagent/2, own_skill/2, workspace_root/2.
:- dynamic own_tool/2, risky_tool/2, manages_tasks/1.
% plugin_of(Agent, Plugin): a project plugin's agent; core's agents have none (ADR 0154).
:- dynamic plugin_of/2.
% plugin_repo(Plugin, Dir): the repo of a loaded plugin; acting_workspace(Ws): the
% workspace of the task the agent acts in, absent outside a task (ADR 0164).
:- dynamic plugin_repo/2, acting_workspace/1.
% handles_feedback(Agent): it triages feedback on task results (ADR 0126).
:- dynamic handles_feedback/1.
% judges_evals(Agent): it reads the items an eval judge task names (ADR 0162).
:- dynamic judges_evals/1.
% labels_evals(Agent): it labels judged items, blind to how they were judged (ADR 0162).
:- dynamic labels_evals/1.
% runs_evals(Agent, Role): the evals team's role, lead | designer | auditor (ADR 0162).
:- dynamic runs_evals/2.
% manages_plugins(Agent): it sets up project plugins with the plugin tools (ADR 0160).
:- dynamic manages_plugins/1.
% claude_memory(Agent, read): it may recall the human's Claude Code notes (ADR 0151).
:- dynamic claude_memory/2.
% capability(Agent, Cap); capability_denied(Cap, Tool), capability_risky(Cap, Tool) (ADR 0100).
:- dynamic capability/2, capability_denied/2, capability_risky/2.
% team(T), team_lead(T, Agent), team_member(T, Agent) (ADR 0096); team_routes/2 uses them.
% addressed_team(T): the action came in as team:T, already resolved to its lead.
:- dynamic team/1, team_lead/2, team_member/2, addressed_team/1.
:- dynamic task_depth/1, task_chain_agent/1, open_tasks/1, budget_left/1, task_over_budget/0.
% task_landed(Checkout): an approved land_plugin landed it in this task;
% task_registered(Plugin): this task registered the plugin (ADR 0161).
:- dynamic task_landed/1, task_registered/1.
:- dynamic thread_hops/1, thread_turns/1, granted/0, tainted/0.
% real_path(Path) and real_dir(Dir): the file a tool reads or edits and its
% working directory with their symlinks followed, when that differs.
% path_unresolved: its path is not certain. tokens_below(First, ignored|open):
% the folder a Grep or Glob searches holds the saved tokens, under First, and
% whether ripgrep's ignore rules keep them out. search_glob(Pattern): a glob of
% that search (ADR 0195).
:- dynamic real_path/1, real_dir/1, path_unresolved/0, tokens_below/2, search_glob/1.
% acting_workdir(Dir): the folder of an agent that calls its browser (ADR 0195).
:- dynamic acting_workdir/1.

% feature_rule(Feature, Agent, Action, Decision, Rule): one rule of a feature,
% each file in rules/features/ holding its own clauses (ADR 0147).
:- multifile feature_rule/5.

% The nested list from actionTerm/1 → a term: send(To), remember(Scope),
% recall(Scope), forget(Scope) with Scope role | project (ADR 0125), ask_human,
% tool(Name, Info) with Info edit(Path, Dir) | bash(Raw, Squashed) |
% read(Path, Dir) for Read, Grep, Glob, LS (ADR 0087) | subagent(Type) |
% skill(Name) | capability(Cap, Tool, Target) for mcp__<Cap>__<Tool>
% (ADR 0100) | none,
% turn, create_task(Agent, Workspace), update_task, reply_task(Rel),
% cancel_task(Rel), get_task(Rel) with Rel own | below | other and
% list_tasks(mine | all) (ADR 0090), workflow(Op, [Reach, Content]) and
% finish_node(Outcome) (ADR 0221), channel(Op, [OwnerTask, OwnerAgent, Taint]),
% feedback(Op) with Op get | list | resolve, amend_memory(Target, Scope,
% Op, NoteJson) with Op remember | forget (ADR 0126),
% eval_check(Target, Cmd) for a case's command in a trial (ADR 0162),
% get_eval_item(Item) for the judge's read of one item (ADR 0162),
% get_label_item(Task) and submit_label(Verdict) for the labeller,
% custom_tool(Name, InputJson) for an agent.ts tool (ADR 0082), other(Kind).
action_term([tool, Name, InfoList], tool(Name, Info)) :- !,
    Info =.. InfoList.
action_term(List, Term) :-
    Term =.. List.

% decide/4 is what the gate queries, in four steps:
% 1. the first decide_rule/4 that applies;
% 2. the rules of the agent's team, then its own, resolve over it by
%    strength (resolve_levels/6, ADRs 0083, 0147, 0148);
% 3. in a tainted thread (one holding an outside event, ADR 0039), a risky
%    action that step 1 allowed becomes ask by tainted_thread/1;
% 4. an ask with a grant for this exact action (the granted fact, ADR 0037)
%    becomes allow by approved/0. No step ever overrides a deny.
% decide_steps/5 is decide/4 with the answer after steps 1, 2 and 3 as
% steps(D0-R0, D1-R1, D2-R2): where the audit and rules/core/trace.pl look.
decide(Agent, Action, D, R) :-
    decide_steps(Agent, Action, _, D, R).

decide_steps(Agent, Action, steps(D0-R0, D1-R1, D2-R2), D, R) :-
    decide_rule(Agent, Action, D0, R0), !,
    resolve_levels(Agent, Action, D0, R0, D1, R1),
    taint(Agent, Action, D1, R1, D2, R2),
    (   D2 == ask, granted
    ->  D = allow, R = 'approved/0'
    ;   D = D2, R = R2
    ).

% Layered rules with strengths (ADR 0148). The levels, least to most
% specific, are the core (the one decide_rule/4 answer), the agent's team
% (teams/<T>/rules/*.pl, module 'team:<T>') and the agent
% (agents/<Id>/rules/*.pl, module 'agent:<Id>', ADR 0083). A level gives
% candidates c(Decision, Strength, Name, Kind), with Strength default | firm
% | invariant:
%   restrict(Action, D, N)    default, tighten       (Name <Prefix>:<N>)
%   uses(Rule[, S])           S or default, tighten  (the lib_restrict/5 answer)
%   rule(Action, D, S, N)     S, general             (the only way to loosen)
% Prefix is the agent's id, or team:<T>. The core candidate has the strength
% rule_strength/3 gives its rule and decision, default when none does.
%
% resolve_levels/6 folds the levels in that order over a state s(D, R, Floor,
% Lock): the decision, its rule, the strictest decision a firm rule above has
% fixed (a level may not go below it) and whether an invariant rule above
% locked the rest. A level, unless locked, takes the general candidates and
% the tighten candidates stricter than D, drops any looser than the Floor,
% and applies the one with the highest strength, then the strictest
% decision, then the first found. A level that loosens names the result
% '<Name>[loosens:<previous rule>]', so a loosening shows wherever the rule
% name goes. A firm rule raises the Floor, an invariant one locks, and a
% firm or invariant tighten candidate that is not stricter still does so.
% Tightening from below always passes a firm rule; only loosening is dropped.
%
% Fail closed: an unknown decision counts as deny; an unknown library rule,
% an unknown strength, an invariant that is not a deny (a team or agent may
% not stop another level from tightening) or a throw while a level runs is
% one invariant deny candidate named '<Prefix>:rules_error'.
resolve_levels(Agent, Action, D0, R0, D, R) :-
    atom(Agent), !,
    core_strength(R0, D0, S0),
    start_state(S0, D0, R0, State0),
    findall(M-P, level_source(Agent, M, P), Levels),
    foldl(apply_level(Agent, Action), Levels, State0, s(D, R, _, _)).
resolve_levels(_, _, D, R, D, R).

% The strengths of core rules, by rule name and decision (a name may decide
% both ways). The rest are default. invariant: nothing below may change it;
% firm: a team or agent may only tighten it.
core_strength(R, D, S) :-
    (   rule_strength(R, D, S0) -> S = S0 ; S = default ).

rule_strength('workflow_wide_scope/2', ask, firm).
rule_strength('human_any/0', allow, invariant).
rule_strength('secret_path/1', deny, invariant).
rule_strength('path_unresolved/1', deny, invariant).
rule_strength('claude_memory_path/1', deny, invariant).
rule_strength('agy_secret_path/1', deny, invariant).
rule_strength('agy_config_path/1', deny, invariant).
rule_strength('agy_search_root/1', deny, firm).
rule_strength('eval_holdout/1', deny, invariant).
rule_strength('human_answers_only/1', deny, invariant).
rule_strength('human_manages_memory/1', deny, invariant).
rule_strength('hop_limit/1', deny, invariant).
rule_strength('turn_limit/1', deny, invariant).
rule_strength('task_budget/1', deny, invariant).
rule_strength('task_depth/1', deny, invariant).
rule_strength('task_cycle/1', deny, invariant).
rule_strength('open_tasks/1', deny, invariant).
rule_strength('capability_denied/2', deny, invariant).
rule_strength('bash_simple/1', deny, firm).
rule_strength('shell_expansion/1', deny, firm).
rule_strength('git_writes_or_runs/1', deny, firm).
rule_strength('git_reads_outside/1', deny, firm).
rule_strength('git_wildcard_option/1', deny, firm).
rule_strength('edit_in_workspace/2', deny, firm).
rule_strength('workspace_allowed/2', deny, firm).
rule_strength('accepts_tasks/2', deny, firm).
rule_strength('workspace_reach/2', deny, firm).
rule_strength('eval_check/2', deny, firm).
rule_strength('amend_memory/4', ask, firm).
rule_strength('amend_memory/4', deny, firm).

start_state(default, D, R, s(D, R, allow, false)).
start_state(firm, D, R, s(D, R, D, false)).
start_state(invariant, D, R, s(D, R, allow, true)).

% The team modules of the agent, then its own, each with its name prefix.
level_source(Agent, M, M) :-
    team_member(T, Agent),
    atom_concat('team:', T, M),
    current_predicate(M:restrict/3).
level_source(Agent, M, Agent) :-
    atom_concat('agent:', Agent, M),
    current_predicate(M:restrict/3).

apply_level(_, _, _, State, State) :-
    State = s(_, _, _, true), !.
apply_level(Agent, Action, M-P, s(D, R, F, false), State) :-
    level_candidates(M, P, Agent, Action, Cs),
    findall(C, ( member(C, Cs), enters(C, D, F) ), Es),
    (   Es = [E|Rest]
    ->  foldl(better, Rest, E, Best),
        apply_candidate(Best, s(D, R, F, false), State1)
    ;   State1 = s(D, R, F, false)
    ),
    foldl(guard, Cs, State1, State).

% A general candidate enters; a tighten one only when stricter than D. Either
% only when not looser than the Floor.
enters(c(Dc, _, _, Kind), D, F) :-
    decision_rank(Dc, _, Rc),
    decision_rank(F, _, Rf),
    Rc >= Rf,
    (   Kind == general
    ->  true
    ;   decision_rank(D, _, Rd), Rc > Rd
    ).

better(C, Best0, Best) :-
    (   beats(C, Best0) -> Best = C ; Best = Best0 ).

beats(c(D1, S1, _, _), c(D0, S0, _, _)) :-
    strength_rank(S1, R1), strength_rank(S0, R0),
    (   R1 > R0
    ->  true
    ;   R1 =:= R0,
        decision_rank(D1, _, K1), decision_rank(D0, _, K0), K1 > K0
    ).

strength_rank(default, 0).
strength_rank(firm, 1).
strength_rank(invariant, 2).

apply_candidate(c(Dc, S, Name, _), s(D, R, F, _), s(Dc, R1, F1, L1)) :-
    decision_rank(Dc, _, Rc),
    decision_rank(D, _, Rd),
    (   Rc < Rd
    ->  format(atom(R1), '~w[loosens:~w]', [Name, R])
    ;   R1 = Name
    ),
    raise(S, Dc, F, F1, L1).

% A firm or invariant tighten candidate that gave way to a stricter answer or
% was not stricter than D still holds what it says against the levels below.
guard(c(Dc, S, _, tighten), s(D, R, F, L), s(D, R, F1, L1)) :-
    S \== default, !,
    raise(S, Dc, F, F1, L0),
    ( L0 == true -> L1 = true ; L1 = L ).
guard(_, State, State).

raise(default, _, F, F, false).
raise(firm, Dc, F, F1, false) :-
    decision_rank(Dc, _, Rc), decision_rank(F, Fn, Rf),
    (   Rc > Rf -> decision_rank(Dc, F1, _) ; F1 = Fn ).
raise(invariant, _, F, F, true).

% The candidates of one level, in order: restrict/3, uses/1, uses/2, rule/4.
level_candidates(M, P, Agent, Action, Cs) :-
    catch(findall(C, candidate(M, P, Agent, Action, C), Cs), _,
          ( qualified(P, rules_error, Name),
            Cs = [c(deny, invariant, Name, general)] )).

candidate(M, P, _, Action, C) :-
    M:restrict(Action, D, N),
    finish(P, N, D, default, tighten, C).
candidate(M, P, Agent, Action, C) :-
    M:uses(Rule),
    library_candidate(M, P, Agent, Action, Rule, default, C).
candidate(M, P, Agent, Action, C) :-
    M:uses(Rule, S),
    library_candidate(M, P, Agent, Action, Rule, S, C).
candidate(M, P, _, Action, C) :-
    M:rule(Action, D, S, N),
    finish(P, N, D, S, general, C).

library_candidate(_, P, Agent, Action, Rule, S, C) :-
    (   \+ \+ clause(lib_restrict(Rule, _, _, _, _), _)
    ->  lib_restrict(Rule, Agent, Action, D, N),
        finish(P, N, D, S, tighten, C)
    ;   throw(unknown_library_rule(Rule))
    ).

% A candidate with its decision made one of allow, ask, deny. A strength
% other than the three, or an invariant that is not a deny, is the error.
finish(P, N, D0, S, Kind, C) :-
    decision_rank(D0, D, _),
    (   atom(S), valid_strength(S, D)
    ->  qualified(P, N, Name), C = c(D, S, Name, Kind)
    ;   qualified(P, rules_error, Name), C = c(deny, invariant, Name, general)
    ).

valid_strength(default, _).
valid_strength(firm, _).
valid_strength(invariant, deny).

qualified(P, N, Name) :-
    format(atom(Name), '~w:~w', [P, N]).

decision_rank(D, allow, 0) :- D == allow, !.
decision_rank(D, ask, 1) :- D == ask, !.
decision_rank(_, deny, 2).

taint(Agent, Action, allow, _, ask, 'tainted_thread/1') :-
    tainted, Agent \== human,
    ( risky(Action) ; risky_tool_call(Agent, Action) ), !.
taint(_, _, D, R, D, R).

% Running a command, editing a file, starting a subagent, or handing work
% to a Claude or agy agent.
risky(tool(_, bash(_, _))).
risky(tool(_, edit(_, _))).
risky(tool(Name, _)) :- subagent_tool(Name).
risky(send(To)) :- coding_agent(To).
risky(create_task(To, _)) :- coding_agent(To).
% Stopping work someone else started (ADR 0090).
risky(cancel_task(other)).
risky(reply_task(other)).
% Handing ops a branch to merge: a case-only batch asks nothing otherwise
% (ADR 0200, 0201).
risky(propose_change(_, _)).
% A capability tool that sends files or typed data out (ADR 0100).
risky(tool(_, capability(Cap, Tool, _))) :- capability_risky(Cap, Tool).
% An agent.ts tool its agent marked risky: true (ADR 0082).
risky_tool_call(Agent, custom_tool(Name, _)) :- risky_tool(Agent, Name).

% The agents that run a coding harness, with a shell and files of their own.
coding_agent(Agent) :- route(Agent, claude_code).
coding_agent(Agent) :- route(Agent, antigravity).

% The rules, in order: the human may do anything, then each feature's rules
% in the order of feature_order/1, then the default. The order is explicit
% so it does not depend on which file loaded first; a new feature file needs
% its name here (a test checks it).
decide_rule(human, _, allow, 'human_any/0') :- !.
decide_rule(A, Act, D, R) :-
    feature_order(Fs), member(F, Fs),
    feature_rule(F, A, Act, D, R), !.
decide_rule(_, _, deny, 'default_deny/0').

feature_order([messaging, turns, memory, tasks, workflows, channels, feedback,
               plugins, agent_code, questions, antigravity, tools,
               capabilities, evals]).

% Claude Code's subagent tool (ADR 0048): Agent, called Task before. A
% subagent's own tool calls reach the gate as the same agent's.
subagent_tool('Agent').
subagent_tool('Task').
