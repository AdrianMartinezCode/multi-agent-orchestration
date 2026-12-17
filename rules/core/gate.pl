% The gate (ADR 0033). decide_rule(Agent, Action, Decision, Rule): ordered
% clauses with cuts, the first that applies wins and names its rule.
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
% (ADR 0083), define restrict(Action, Decision, Name). The strictest answer
% replaces the decision only when it is stricter, named '<Id>:<Name>'; so
% they can tighten but never loosen. An unknown decision or an error while
% running them counts as deny.
agent_restrict(Agent, Action, D0, R0, D, R) :-
    D0 \== deny, atom(Agent),
    atom_concat('agent:', Agent, M),
    current_predicate(M:restrict/3), !,
    catch(findall(D1-N1, M:restrict(Action, D1, N1), Found), _,
          Found = [deny-rules_error]),
    foldl(stricter, Found, D0-keep, D-Why),
    (   Why == keep
    ->  R = R0
    ;   format(atom(R), '~w:~w', [Agent, Why])
    ).
agent_restrict(_, _, D, R, D, R).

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

decide_rule(human, _, allow, 'human_any/0') :- !.
decide_rule(_, send(_), deny, 'hop_limit/1') :-
    thread_hops(H), max_hops(Max), H + 1 > Max, !.
% A task that spent its budget runs no more turns (ADR 0067).
decide_rule(_, turn, deny, 'task_budget/1') :-
    task_over_budget, !.
decide_rule(_, turn, D, 'turn_limit/1') :- !,
    (   thread_turns(T), max_thread_turns(Max), T < Max
    ->  D = allow
    ;   D = deny
    ).
decide_rule(Agent, send(To), D, 'can_message/2') :- !,
    ( can_message(Agent, To) -> D = allow ; D = deny ).
% An agent's own memory, by scope role | project (ADR 0125).
decide_rule(_, remember(_), allow, 'remember_own/1') :- !.
decide_rule(_, recall(_), allow, 'recall_own/1') :- !.
decide_rule(_, forget(_), allow, 'forget_own/1') :- !.
% Tasks (ADR 0065): the receiving agent lists who may hand it one. Which task
% an update touches is checked before the gate: only the task's own agent
% updates it. A cancel, read or reply arrives with how the task relates to the
% caller (ADR 0090, 0114).
% Then the delegation guards (ADR 0067), limits in limits.pl.
decide_rule(Agent, create_task(To, _), deny, 'accepts_tasks/2') :-
    \+ ( agent(To), accepts_task(To, Agent) ), !.
% 'external:*' takes every outside session, and no agent (ADR 0090).
accepts_task(To, Agent) :- accepts_tasks_from(To, Agent), !.
accepts_task(To, _) :- accepts_tasks_from(To, '*'), !.
accepts_task(To, Agent) :-
    accepts_tasks_from(To, 'external:*'),
    sub_atom(Agent, 0, _, _, 'external:').
% A task that names a folder (ADR 0073): the agent's default or one of its
% workspaces, or inside one. TypeScript already made it a repo's top.
decide_rule(_, create_task(To, Ws), deny, 'workspace_allowed/2') :-
    Ws \== none,
    \+ ( workspace_root(To, Dir), inside(Dir, Ws) ), !.
decide_rule(_, create_task(_, _), deny, 'task_depth/1') :-
    task_depth(D), max_task_depth(Max), D + 1 > Max, !.
decide_rule(_, create_task(To, _), deny, 'task_cycle/1') :-
    task_chain_agent(To), !.
decide_rule(_, create_task(_, _), deny, 'open_tasks/1') :-
    open_tasks(N), max_open_tasks(Max), N >= Max, !.
decide_rule(_, create_task(_, _), deny, 'task_budget/1') :-
    budget_left(R), R =< 0, !.
% A lead handing a task to a member of its own team (ADR 0096): allowed only
% when the guards above let it through; the name shows the routing in audits.
decide_rule(Agent, create_task(To, _), allow, 'team_routes/2') :-
    team_lead(T, Agent), team_member(T, To), To \== Agent, !.
decide_rule(_, create_task(_, _), allow, 'accepts_tasks/2') :- !.
decide_rule(_, update_task, allow, 'own_task/0') :- !.
% A caller may cancel, read or answer a task it created and every task below
% one; another's only with manages_tasks: true (ADR 0090, 0114).
decide_rule(Agent, reply_task(other), D, 'manages_tasks/1') :- !,
    ( manages_tasks(Agent) -> D = allow ; D = deny ).
decide_rule(_, reply_task(_), allow, 'own_task/0') :- !.
decide_rule(Agent, cancel_task(other), D, 'manages_tasks/1') :- !,
    ( manages_tasks(Agent) -> D = allow ; D = deny ).
decide_rule(_, cancel_task(_), allow, 'own_task/0') :- !.
decide_rule(Agent, get_task(other), D, 'manages_tasks/1') :- !,
    ( manages_tasks(Agent) -> D = allow ; D = deny ).
decide_rule(_, get_task(_), allow, 'own_task/0') :- !.
decide_rule(Agent, list_tasks(all), D, 'manages_tasks/1') :- !,
    ( manages_tasks(Agent) -> D = allow ; D = deny ).
decide_rule(_, list_tasks(_), allow, 'own_task/0') :- !.
% A workflow is readable by the agents it is attached to, directly or through
% their team (ADR 0108). own_workflow/2 holds root names; any path below one is
% allowed, and the tool says whether it exists (ADR 0110).
decide_rule(Agent, read_workflow(W), D, 'own_workflow/2') :- !,
    ( workflow_root(W, Root), own_workflow(Agent, Root) -> D = allow ; D = deny ).

workflow_root(W, Root) :- atomic_list_concat([Root|_], '/', W).
% The plan of an adaptive workflow run is read and written by the agents that
% read that workflow (ADR 0120); the tool checks the run is the caller's task
% or above it.
decide_rule(Agent, plan(_, W), D, 'adaptive_workflow/2') :- !,
    ( adaptive_workflow(Agent, W) -> D = allow ; D = deny ).
% Feedback on task results (ADR 0126): only an agent with handles_feedback reads
% and resolves it. A note it proposes for another agent's memory always asks:
% feedback is outside text, and memory steers every later turn of that agent.
% The note is in the action, so a grant covers that note only.
decide_rule(Agent, feedback(_), D, 'handles_feedback/1') :- !,
    ( handles_feedback(Agent) -> D = allow ; D = deny ).
decide_rule(Agent, amend_memory(Target, _, _, _), D, 'amend_memory/4') :- !,
    (   handles_feedback(Agent), agent(Target), Target \== Agent
    ->  D = ask
    ;   D = deny
    ).
% An agent may call the tools its own agent.ts defines, and no other's (ADR 0082).
decide_rule(Agent, custom_tool(Name, _), D, 'own_tool/2') :- !,
    ( own_tool(Agent, Name) -> D = allow ; D = deny ).
% Asking the human grants nothing, so every agent may, tainted or not (ADR 0055).
decide_rule(_, ask_human, allow, 'ask_human_any/0') :- !.
% Only the human answers questions; outside sessions propose, the human confirms (ADR 0144).
decide_rule(_, answer_question, deny, 'human_answers_only/1') :- !.
% An action of that kind with no tool behind it reaches the gate as other(Kind).
decide_rule(_, other(answer_question), deny, 'human_answers_only/1') :- !.
decide_rule(_, tool(Name, _), deny, 'human_answers_only/1') :-
    atom(Name),
    ( member(Name, [answer_question, confirm_answer])
    ; sub_atom(Name, _, _, 0, '__answer_question')
    ; sub_atom(Name, _, _, 0, '__confirm_answer')
    ), !.
% Outside callers' saved tokens (data/externals/<name>.token) are never read
% by an agent: with one it could act as that session (ADR 0094).
decide_rule(_, tool(_, read(Path, _)), deny, 'secret_path/1') :-
    atom(Path), Path \== none,
    ( sub_atom(Path, _, _, _, '/data/externals/')
    ; sub_atom(Path, _, _, 0, '.token')
    ), !.
decide_rule(_, tool(Name, _), allow, 'read_only_tool/1') :-
    read_only_tool(Name), !.
decide_rule(_, tool(_, edit(Path, Dir)), D, 'edit_in_workspace/2') :- !,
    ( inside(Dir, Path) -> D = allow ; D = deny ).
decide_rule(_, tool(_, bash(Raw, _)), deny, 'bash_simple/1') :-
    compound_shell(Raw), !.
decide_rule(Agent, tool(_, bash(_, Cmd)), D, 'bash_allowed/2') :- !,
    ( bash_ok(Agent, Cmd) -> D = allow ; D = deny ).
decide_rule(Agent, tool(Name, _), D, 'web_allowed/1') :-
    web_tool(Name), !,
    ( web(Agent) -> D = allow ; D = deny ).
decide_rule(Agent, tool(Name, Info), D, 'subagent_allowed/1') :-
    subagent_tool(Name), !,
    ( subagents(Agent), own_subagent(Agent, Info) -> D = allow ; D = deny ).
% An agent that names its own subagents may start only those (ADR 0069).
own_subagent(Agent, _) :- \+ named_subagent(Agent, _), !.
own_subagent(Agent, subagent(Type)) :- named_subagent(Agent, Type).
% An agent may load only its own skills (ADR 0078): its instructions, read
% from its own folder, so not risky in a tainted thread.
decide_rule(Agent, tool('Skill', Info), D, 'skill_allowed/1') :- !,
    ( Info = skill(Name), own_skill(Agent, Name) -> D = allow ; D = deny ).
% Capabilities (ADR 0100): an agent may use the tools of the capabilities it
% lists, except the ones a capability never allows.
decide_rule(_, tool(_, capability(Cap, Tool, _)), deny, 'capability_denied/2') :-
    capability_denied(Cap, Tool), !.
decide_rule(Agent, tool(_, capability(Cap, _, _)), D, 'capability_allowed/2') :- !,
    ( capability(Agent, Cap) -> D = allow ; D = deny ).
decide_rule(_, tool(Name, _), allow, 'agentbus_tool/1') :-
    sub_atom(Name, 0, _, _, 'mcp__agentbus__'), !.
decide_rule(_, _, deny, 'default_deny/0').

% Claude Code tools that only read or plan. ToolSearch loads deferred tool
% schemas (agentbus tools are deferred) and runs nothing.
read_only_tool('Read').
read_only_tool('Glob').
read_only_tool('Grep').
read_only_tool('LS').
read_only_tool('TodoWrite').
read_only_tool('ToolSearch').

% Claude Code tools that reach the internet; allowed only with web: true.
web_tool('WebSearch').
web_tool('WebFetch').

% Claude Code's subagent tool (ADR 0048): Agent, called Task before. A
% subagent's own tool calls reach the gate as the same agent's.
subagent_tool('Agent').
subagent_tool('Task').

% Path is Dir or below it. Both are absolute and resolved; none is missing.
inside(Dir, Path) :-
    Dir \== none, Path \== none,
    (   Path == Dir
    ->  true
    ;   ( sub_atom(Dir, _, 1, 0, '/') -> Prefix = Dir
        ; atom_concat(Dir, '/', Prefix) ),
        sub_atom(Path, 0, _, _, Prefix)
    ).

% Shell syntax that chains, pipes, substitutes or redirects.
compound_shell(Raw) :-
    sub_atom(Raw, _, 1, _, C),
    memberchk(C, [';', '&', '|', '`', '<', '>', '\n']), !.
compound_shell(Raw) :-
    sub_atom(Raw, _, _, _, '$(').

% A non-empty squashed command equal to an allowed prefix or starting with
% it plus a space (whole words: ls does not allow lsof).
bash_ok(Agent, Cmd) :-
    Cmd \== '',
    bash_prefix(Agent, Prefix),
    (   Cmd == Prefix
    ;   atom_concat(Prefix, ' ', Head),
        sub_atom(Cmd, 0, _, _, Head)
    ), !.
