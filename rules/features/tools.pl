% Claude Code's own tools: reads, edits, Bash, the web, subagents and skills.
:- discontiguous feature_rule/5.

% Outside callers' saved tokens (data/externals/<name>.token) are never read
% by an agent: with one it could act as that session (ADR 0094).
feature_rule(tools, _, tool(_, read(Path, _)), deny, 'secret_path/1') :-
    atom(Path), Path \== none,
    ( sub_atom(Path, _, _, _, '/data/externals/')
    ; sub_atom(Path, _, _, 0, '.token')
    ), !.
feature_rule(tools, _, tool(Name, _), allow, 'read_only_tool/1') :-
    read_only_tool(Name), !.
feature_rule(tools, _, tool(_, edit(Path, Dir)), D, 'edit_in_workspace/2') :- !,
    ( inside(Dir, Path) -> D = allow ; D = deny ).
feature_rule(tools, _, tool(_, bash(Raw, _)), deny, 'bash_simple/1') :-
    compound_shell(Raw), !.
feature_rule(tools, Agent, tool(_, bash(_, Cmd)), D, 'bash_allowed/2') :- !,
    ( bash_ok(Agent, Cmd) -> D = allow ; D = deny ).
feature_rule(tools, Agent, tool(Name, _), D, 'web_allowed/1') :-
    web_tool(Name), !,
    ( web(Agent) -> D = allow ; D = deny ).
feature_rule(tools, Agent, tool(Name, Info), D, 'subagent_allowed/1') :-
    subagent_tool(Name), !,
    ( subagents(Agent), own_subagent(Agent, Info) -> D = allow ; D = deny ).
% An agent that names its own subagents may start only those (ADR 0069).
own_subagent(Agent, _) :- \+ named_subagent(Agent, _), !.
own_subagent(Agent, subagent(Type)) :- named_subagent(Agent, Type).
% An agent may load only its own skills (ADR 0078): its instructions, read
% from its own folder, so not risky in a tainted thread.
feature_rule(tools, Agent, tool('Skill', Info), D, 'skill_allowed/1') :- !,
    ( Info = skill(Name), own_skill(Agent, Name) -> D = allow ; D = deny ).

% Claude Code tools that only read or plan. ToolSearch loads deferred tool
% schemas (agentbus tools are deferred) and runs nothing.
read_only_tool('Read').
read_only_tool('Glob').
read_only_tool('Grep').
read_only_tool('LS').
read_only_tool('TodoWrite').
read_only_tool('ToolSearch').

% Claude Code tools that reach the internet; allowed only with web: true.
web_tool('WebSearch').
web_tool('WebFetch').

% Shell syntax that chains, pipes, substitutes or redirects.
compound_shell(Raw) :-
    sub_atom(Raw, _, 1, _, C),
    memberchk(C, [';', '&', '|', '`', '<', '>', '\n']), !.
compound_shell(Raw) :-
    sub_atom(Raw, _, _, _, '$(').

% A non-empty squashed command equal to an allowed prefix or starting with
% it plus a space (whole words: ls does not allow lsof).
bash_ok(Agent, Cmd) :-
    Cmd \== '',
    bash_prefix(Agent, Prefix),
    (   Cmd == Prefix
    ;   atom_concat(Prefix, ' ', Head),
        sub_atom(Cmd, 0, _, _, Head)
    ), !.
