% Library rules about handing tasks on (ADR 0086, 0147).
:- multifile lib_restrict/5.

% uses(no_delegation): the agent creates no task for anyone.
lib_restrict(no_delegation, _, create_task(_, _), deny, no_delegation).

% uses(no_workflows): the agent has no use of the workflow tool.
lib_restrict(no_workflows, _, workflow(_, _), deny, no_workflows).

% uses(no_channel): the agent neither reads nor posts on a channel.
lib_restrict(no_channel, _, channel(_, _), deny, no_channel).

% uses(no_channel_posts): the agent only reads its channels.
lib_restrict(no_channel_posts, _, channel(Op, _), deny, no_channel_posts) :-
    memberchk(Op, [post, reply]).

% uses(delegate_team_or(Name, Cross)): a team's lead creates tasks only for the
% other members of its team, for the agents in Cross (across teams), and for a
% plugin's agent its task can reach (workspace_reach/2, ADR 0086, 0147, 0164).
lib_restrict(delegate_team_or(Name, Cross), Agent, create_task(To, _), deny, Name) :-
    \+ ( team_lead(T, Agent), team_member(T, To), To \== Agent ),
    \+ memberchk(To, Cross),
    \+ ( plugin_of(To, _), workspace_reach(Agent, To) ).

% uses(delegate_only(Name, Agents)): the agent creates tasks only for Agents.
lib_restrict(delegate_only(Name, Agents), _, create_task(To, _), deny, Name) :-
    \+ memberchk(To, Agents).

% uses(delegate_only_or_ask(Name, Agents)): like delegate_only, but a task for a
% plugin agent (its id holds a '.') asks the human first, once per task (ADR 0160),
% unless the plugin is one this task registered (task_registered/1): the human's
% answer to "evaluate now" covers those tasks (ADR 0161).
lib_restrict(delegate_only_or_ask(Name, Agents), _, create_task(To, _), deny, Name) :-
    \+ memberchk(To, Agents),
    \+ sub_atom(To, _, _, _, '.').
lib_restrict(delegate_only_or_ask(Name, Agents), _, create_task(To, _), ask, Name) :-
    \+ memberchk(To, Agents),
    sub_atom(To, _, _, _, '.'),
    \+ ( plugin_of(To, Plugin), task_registered(Plugin) ).
