% The plugin tools (ADR 0160): only an agent with manages_plugins reads the
% plugin format, scaffolds, validates and lists. Registering a plugin always
% asks; the repo is in the action, so a grant covers that repo only. Landing
% the task branch always asks too; the action names the checkout, the branch
% and the commit, so a grant covers that one commit.
:- discontiguous feature_rule/5.

feature_rule(plugins, Agent, plugin_read(_), D, 'manages_plugins/1') :- !,
    ( manages_plugins(Agent) -> D = allow ; D = deny ).
feature_rule(plugins, Agent, register_plugin(_), D, 'register_plugin/1') :- !,
    ( manages_plugins(Agent) -> D = ask ; D = deny ).
feature_rule(plugins, Agent, land_plugin(_, _, _), D, 'land_plugin/3') :- !,
    ( manages_plugins(Agent) -> D = ask ; D = deny ).
