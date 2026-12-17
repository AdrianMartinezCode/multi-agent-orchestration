% Library rules about handing tasks on (ADR 0086, 0147).
:- multifile lib_restrict/5.

% uses(no_delegation): the agent creates no task for anyone.
lib_restrict(no_delegation, _, create_task(_, _), deny, no_delegation).

% uses(delegate_team_or(Name, Cross)): a team's lead creates tasks only for the
% other members of its team, and for the agents in Cross (across teams).
lib_restrict(delegate_team_or(Name, Cross), Agent, create_task(To, _), deny, Name) :-
    \+ ( team_lead(T, Agent), team_member(T, To), To \== Agent ),
    \+ memberchk(To, Cross).

% uses(delegate_only(Name, Agents)): the agent creates tasks only for Agents.
lib_restrict(delegate_only(Name, Agents), _, create_task(To, _), deny, Name) :-
    \+ memberchk(To, Agents).
