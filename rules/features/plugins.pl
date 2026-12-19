% The plugin tools (ADR 0160): only an agent with manages_plugins reads the
% plugin format, scaffolds, validates and lists. Landing the task branch always
% asks; the action names the checkout, the branch and the commit, so a grant
% covers that one commit. Registering asks too, the repo being in the action,
% except right after a land: the checkout this same task landed with an
% approved land_plugin registers without a second ask (ADR 0161). The land
% approval is the human's one check, and its text says it also registers.
:- discontiguous feature_rule/5.

feature_rule(plugins, Agent, plugin_read(_), D, 'manages_plugins/1') :- !,
    ( manages_plugins(Agent) -> D = allow ; D = deny ).
feature_rule(plugins, Agent, register_plugin(Repo), D, 'register_plugin/1') :- !,
    (   \+ manages_plugins(Agent) -> D = deny
    ;   task_landed(Repo) -> D = allow
    ;   D = ask
    ).
feature_rule(plugins, Agent, land_plugin(_, _, _), D, 'land_plugin/3') :- !,
    ( manages_plugins(Agent) -> D = ask ; D = deny ).
