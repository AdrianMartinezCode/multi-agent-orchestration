% Capabilities (ADR 0100): an agent may use the tools of the capabilities it
% lists, except the ones a capability never allows. The agentbus tools come
% last: they are the gate's own MCP server, open to every agent.
:- discontiguous feature_rule/5.

feature_rule(capabilities, _, tool(_, capability(Cap, Tool, _)), deny, 'capability_denied/2') :-
    capability_denied(Cap, Tool), !.
feature_rule(capabilities, Agent, tool(_, capability(Cap, _, _)), D, 'capability_allowed/2') :- !,
    ( capability(Agent, Cap) -> D = allow ; D = deny ).
feature_rule(capabilities, _, tool(Name, _), allow, 'agentbus_tool/1') :-
    sub_atom(Name, 0, _, _, 'mcp__agentbus__'), !.
