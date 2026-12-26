% The bughunt lead writes only its run files under bughunt/, hands tasks to its
% crawler and to the core and UI agents a hunt needs, and its merges run the
% repo's hooks.
uses(edit_only(bughunt_only, ['/bughunt'])).
uses(delegate_team_or(bughunt_agents, [scout, verifier, debugger, builder, reviewer, 'ux-evaluator'])).
uses(no_verify_skip).
