% The lead hands each step to an agent of its workflows, and never touches
% code itself (ADR 0086). `adaptive-change` adds the planner and the step
% library's scout, debugger, researcher and ux-evaluator (ADR 0120);
% `verify-change` adds the verifier (ADR 0119). The team's own members come
% with delegate_team_or, the researcher and the ux-evaluator are across teams.
uses(delegate_team_or(flow_agents_only, [researcher, 'ux-evaluator'])).
uses(no_edit(no_code)).
