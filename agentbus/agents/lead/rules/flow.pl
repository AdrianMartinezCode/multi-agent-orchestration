% The lead hands each step to an agent of its workflows, and never touches
% code itself (ADR 0086). The team's own members come with delegate_team_or; the
% researcher and the ux-evaluator, which a workflow may need too, are of other
% teams.
uses(delegate_team_or(flow_agents_only, [researcher, 'ux-evaluator'])).
uses(no_edit(no_code)).
