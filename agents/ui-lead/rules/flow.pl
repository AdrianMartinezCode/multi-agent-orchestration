% The UI lead hands steps to its two members and, across teams, to the
% builder; it never edits files itself (ADR 0100).
restrict(create_task(To, _), deny, ui_flow_agents_only) :-
    \+ memberchk(To, ['ux-evaluator', 'ui-designer', builder]).
restrict(tool(_, edit(_, _)), deny, no_edits).
