% The UI lead hands steps to its two members and, across teams, to the
% builder. It never edits files itself (ADR 0100).
uses(delegate_team_or(ui_flow_agents_only, [builder])).
uses(no_edit(no_edits)).
