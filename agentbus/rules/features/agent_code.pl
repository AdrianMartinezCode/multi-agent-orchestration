% An agent may call the tools its own agent.ts defines, and no other's (ADR 0082).
:- discontiguous feature_rule/5.

feature_rule(agent_code, Agent, custom_tool(Name, _), D, 'own_tool/2') :- !,
    ( own_tool(Agent, Name) -> D = allow ; D = deny ).
