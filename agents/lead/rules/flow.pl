% The lead hands each step to an agent of its workflows, and never touches
% code itself (ADR 0086). `adaptive-change` adds the planner and the step
% library's scout, debugger, researcher and ux-evaluator (ADR 0120);
% `verify-change` adds the verifier (ADR 0119).
restrict(create_task(To, _), deny, flow_agents_only) :-
    \+ memberchk(To, [architect, builder, reviewer, planner, scout, debugger,
                      researcher, 'ux-evaluator', verifier]).
restrict(tool(_, edit(_, _)), deny, no_code).
