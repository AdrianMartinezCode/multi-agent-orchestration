% The gate (ADR 0033). decide_rule(Agent, Action, Decision, Rule): the first
% feature_rule/5 that applies wins and names its rule; the features sit in
% rules/features/<feature>.pl and are tried in the order of feature_order/1.
% Rule names match the old TypeScript table (ADR 0033); hop_limit/1 and
% turn_limit/1 read rules/core/limits.pl (ADR 0035). Facts come from
% src/adapters/swipl/facts.ts (ADR 0032).

:- dynamic agent/1, route/2, kind/2, can_message/2, bash_prefix/2, web/1, subagents/1.
:- dynamic accepts_tasks_from/2, named_subagent/2, own_skill/2, workspace_root/2.
:- dynamic own_tool/2, risky_tool/2, manages_tasks/1, own_workflow/2.
% handles_feedback(Agent): it triages feedback on task results (ADR 0126).
:- dynamic handles_feedback/1.
% adaptive_workflow(Agent, Name): an own workflow of kind adaptive (ADR 0120).
:- dynamic adaptive_workflow/2.
% capability(Agent, Cap); capability_denied(Cap, Tool), capability_risky(Cap, Tool) (ADR 0100).
:- dynamic capability/2, capability_denied/2, capability_risky/2.
% team(T), team_lead(T, Agent), team_member(T, Agent) (ADR 0096); team_routes/2 uses them.
% addressed_team(T): the action came in as team:T, already resolved to its lead.
:- dynamic team/1, team_lead/2, team_member/2, addressed_team/1.
:- dynamic task_depth/1, task_chain_agent/1, open_tasks/1, budget_left/1, task_over_budget/0.
:- dynamic thread_hops/1, thread_turns/1, granted/0, tainted/0.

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
% list_tasks(mine | all) (ADR 0090), read_workflow(Path) (ADR 0108),
% plan(Op, Workflow) with Op get | set | update (ADR 0120),
% feedback(Op) with Op get | list | resolve, amend_memory(Target, Scope,
% Op, NoteJson) with Op remember | forget (ADR 0126),
% custom_tool(Name, InputJson) for an agent.ts tool (ADR 0082), other(Kind).
action_term([tool, Name, InfoList], tool(Name, Info)) :- !,
    Info =.. InfoList.
action_term(List, Term) :-
    Term =.. List.

% decide/4 is what the gate queries, in four steps:
% 1. the first decide_rule/4 that applies;
% 2. the acting agent's own rules may make it stricter (ADR 0083);
% 3. in a tainted thread (one holding an outside event, ADR 0039), a risky
%    action that step 1 allowed becomes ask by tainted_thread/1;
% 4. an ask with a grant for this exact action (the granted fact, ADR 0037)
%    becomes allow by approved/0. No step ever overrides a deny.
decide(Agent, Action, D, R) :-
    decide_rule(Agent, Action, D0, R0), !,
    agent_restrict(Agent, Action, D0, R0, D1, R1),
    taint(Agent, Action, D1, R1, D2, R2),
    (   D2 == ask, granted
    ->  D = allow, R = 'approved/0'
    ;   D = D2, R = R2
    ).

% An agent's own rules, agents/<Id>/rules/*.pl in module 'agent:<Id>'
% (ADR 0083), and its team's, teams/<T>/rules/*.pl in module 'team:<T>'
% (ADR 0147), define restrict(Action, Decision, Name) and declare library
% rules with uses(Rule), answered by lib_restrict/5. The strictest answer
% replaces the decision only when it is stricter, named '<Id>:<Name>' or
% 'team:<T>:<Name>'; so they can tighten but never loosen. The agent's
% restrict/3 answers come first, then its declarations in clause order, then
% the team's the same way, and a tie goes to the first. An unknown decision,
% an unknown library rule or an error while running them counts as deny.
agent_restrict(Agent, Action, D0, R0, D, R) :-
    D0 \== deny, atom(Agent), !,
    findall(D1-N1, restrict_answer(Agent, Action, D1, N1), Found),
    foldl(stricter, Found, D0-keep, D-Why),
    (   Why == keep
    ->  R = R0
    ;   R = Why
    ).
agent_restrict(_, _, D, R, D, R).

% The answers of one source: its module M and the Prefix of its names, the
% agent's own id or 'team:<T>'. An error in a source counts as one deny.
restrict_answer(Agent, Action, D, Name) :-
    restrict_source(Agent, M, Prefix),
    catch(findall(D1-N1, source_answer(M, Agent, Action, D1, N1), Found), _,
          Found = [deny-rules_error]),
    member(D-N, Found),
    format(atom(Name), '~w:~w', [Prefix, N]).

restrict_source(Agent, M, Agent) :-
    atom_concat('agent:', Agent, M),
    current_predicate(M:restrict/3).
restrict_source(Agent, M, M) :-
    team_member(T, Agent),
    atom_concat('team:', T, M),
    current_predicate(M:restrict/3).

source_answer(M, _, Action, D, N) :-
    M:restrict(Action, D, N).
source_answer(M, Agent, Action, D, N) :-
    M:uses(Rule),
    (   \+ \+ clause(lib_restrict(Rule, _, _, _, _), _)
    ->  lib_restrict(Rule, Agent, Action, D, N)
    ;   throw(unknown_library_rule(Rule))
    ).

stricter(D1-N1, D0-W0, D-W) :-
    decision_rank(D1, Dn, Rank1),
    decision_rank(D0, _, Rank0),
    (   Rank1 > Rank0 -> D = Dn, W = N1 ; D = D0, W = W0 ).

decision_rank(D, allow, 0) :- D == allow, !.
decision_rank(D, ask, 1) :- D == ask, !.
decision_rank(_, deny, 2).

taint(Agent, Action, allow, _, ask, 'tainted_thread/1') :-
    tainted, Agent \== human,
    ( risky(Action) ; risky_tool_call(Agent, Action) ), !.
taint(_, _, D, R, D, R).

% Running a command, editing a file, starting a subagent, or handing work
% to a Claude agent.
risky(tool(_, bash(_, _))).
risky(tool(_, edit(_, _))).
risky(tool(Name, _)) :- subagent_tool(Name).
risky(send(To)) :- route(To, claude_code).
risky(create_task(To, _)) :- route(To, claude_code).
% Stopping work someone else started (ADR 0090).
risky(cancel_task(other)).
risky(reply_task(other)).
% A capability tool that sends files or typed data out (ADR 0100).
risky(tool(_, capability(Cap, Tool, _))) :- capability_risky(Cap, Tool).
% An agent.ts tool its agent marked risky: true (ADR 0082).
risky_tool_call(Agent, custom_tool(Name, _)) :- risky_tool(Agent, Name).

% The rules, in order: the human may do anything, then each feature's rules
% in the order of feature_order/1, then the default. The order is explicit
% so it does not depend on which file loaded first; a new feature file needs
% its name here (a test checks it).
decide_rule(human, _, allow, 'human_any/0') :- !.
decide_rule(A, Act, D, R) :-
    feature_order(Fs), member(F, Fs),
    feature_rule(F, A, Act, D, R), !.
decide_rule(_, _, deny, 'default_deny/0').

feature_order([messaging, turns, memory, tasks, workflows, feedback,
               agent_code, questions, tools, capabilities]).

% Claude Code's subagent tool (ADR 0048): Agent, called Task before. A
% subagent's own tool calls reach the gate as the same agent's.
subagent_tool('Agent').
subagent_tool('Task').
