% The rules of an agy agent (runner antigravity-cli, route antigravity), tried
% before the tools rules: secrets, its hook config and searches from outside.
:- discontiguous feature_rule/5.

% No .env file and nothing in a .gemini folder is read, edited or named. A
% shell glob on a dot name (`.env*`, `.*`) can reach them, so it counts too.
feature_rule(antigravity, Agent, tool(_, Info), deny, 'agy_secret_path/1') :-
    route(Agent, antigravity),
    agy_segment(Info, Segment),
    agy_secret(Segment), !.
% Nor a command whose words the shell rewrites: it could name either.
feature_rule(antigravity, Agent, tool(_, bash(Raw, _)), deny, 'agy_secret_path/1') :-
    route(Agent, antigravity),
    shell_rewrite(Raw), !.
% Nor a command with either name inside a word: `:(top).env`, `'cat .env'`.
feature_rule(antigravity, Agent, tool(_, bash(Raw, _)), deny, 'agy_secret_path/1') :-
    route(Agent, antigravity),
    shell_words(Raw, Words),
    member(Word, Words),
    agy_secret_inside(Word), !.
% A .agents folder holds hooks and MCP config, ours with the turn token.
feature_rule(antigravity, Agent, tool(_, Info), deny, 'agy_config_path/1') :-
    route(Agent, antigravity),
    agy_segment(Info, '.agents'), !.
% A search starts inside the worktree.
feature_rule(antigravity, Agent, tool(Name, read(Path, Dir)), deny, 'agy_search_root/1') :-
    route(Agent, antigravity),
    memberchk(Name, ['Grep', 'Glob', 'LS']),
    \+ all_inside(Dir, Path), !.

% One segment of a path the action reads or edits, or of one its command names.
agy_segment(Info, Segment) :-
    agy_path(Info, Path),
    atom(Path),
    atomic_list_concat(Segments, '/', Path),
    member(Segment, Segments).

agy_path(read(Path, _), Opened) :- opened_path(Path, Opened).
agy_path(edit(Path, _), Opened) :- opened_path(Path, Opened).
agy_path(bash(Raw, _), Path) :- command_path(Raw, Path).

agy_secret(Segment) :- agy_secret_name(Segment).
% Attached to an option's letters: `-f.env`.
agy_secret(Segment) :-
    sub_atom(Segment, 0, 1, _, '-'),
    sub_atom(Segment, Before, _, 0, Name),
    Before > 0,
    agy_secret_name(Name).
agy_secret(Segment) :-
    sub_atom(Segment, 0, _, _, '.'),
    sub_atom(Segment, _, 1, _, C),
    memberchk(C, ['*', '?', '[', '$']).

agy_secret_name('.env').
agy_secret_name('.gemini').
agy_secret_name(Name) :- sub_atom(Name, 0, _, _, '.env.').

% `.env` or `.gemini` at a name boundary: no name character or dot before it,
% no name character after it (`.env.local` counts, `.envrc` does not).
agy_secret_inside(Word) :-
    member(Secret, ['.env', '.gemini']),
    sub_atom(Word, Before, Length, _, Secret),
    \+ ( sub_atom(Word, P, 1, _, C), P =:= Before - 1,
         ( agy_name_char(C) ; C == '.' ) ),
    \+ ( sub_atom(Word, N, 1, _, D), N =:= Before + Length,
         agy_name_char(D) ).

agy_name_char(C) :- code_type(C, csym), !.
agy_name_char('-').
