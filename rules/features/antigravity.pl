% The rules of an agy agent (runner antigravity-cli, route antigravity), tried
% before the tools rules: secrets, its hook config and searches from outside.
:- discontiguous feature_rule/5.

% No .env file and nothing in a .gemini folder is read, edited or named. A
% shell glob on a dot name (`.env*`, `.*`) can reach them, so it counts too.
feature_rule(antigravity, Agent, tool(_, Info), deny, 'agy_secret_path/1') :-
    route(Agent, antigravity),
    agy_segment(Info, Segment),
    agy_secret(Segment), !.
% A .agents folder holds hooks and MCP config, ours with the turn token.
feature_rule(antigravity, Agent, tool(_, Info), deny, 'agy_config_path/1') :-
    route(Agent, antigravity),
    agy_segment(Info, '.agents'), !.
% A search starts inside the worktree.
feature_rule(antigravity, Agent, tool(Name, read(Path, Dir)), deny, 'agy_search_root/1') :-
    route(Agent, antigravity),
    memberchk(Name, ['Grep', 'Glob', 'LS']),
    \+ inside(Dir, Path), !.

% One segment of a path the action reads or edits, or of one its command names.
agy_segment(Info, Segment) :-
    agy_path(Info, Path),
    atom(Path),
    atomic_list_concat(Segments, '/', Path),
    member(Segment, Segments).

agy_path(read(Path, _), Path).
agy_path(edit(Path, _), Path).
agy_path(bash(Raw, _), Path) :- command_path(Raw, Path).

agy_secret('.env').
agy_secret('.gemini').
agy_secret(Segment) :- sub_atom(Segment, 0, _, _, '.env.').
agy_secret(Segment) :-
    sub_atom(Segment, 0, _, _, '.'),
    sub_atom(Segment, _, 1, _, C),
    memberchk(C, ['*', '?', '[', '$']).
