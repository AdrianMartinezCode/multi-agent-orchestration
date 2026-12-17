% The ML planner hands each step to the ML agents, the reviewer or the
% researcher, and writes only its plan under runs/ (ADR 0087).
uses(delegate_team_or(ml_agents_only, [reviewer, researcher])).
uses(edit_only(plan_only, ['/runs'])).
