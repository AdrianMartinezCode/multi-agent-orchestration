% Claude Code's own tools: reads, edits, Bash, the web, subagents and skills.
:- discontiguous feature_rule/5.

% Outside callers' saved tokens (data/externals/<name>.token) are never read
% by an agent: with one it could act as that session (ADR 0094, 0195). Not by
% their path or a symlink to it, a search that would reach them, or a command
% that names them or lets git read past the repo (that clause is below the
% other Bash denies, which keep their names).
feature_rule(tools, _, tool(_, read(Path, _)), deny, 'secret_path/1') :-
    opened_path(Path, Read),
    token_path(Read), !.
feature_rule(tools, _, tool(Tool, read(_, _)), deny, 'secret_path/1') :-
    search_reaches_tokens(Tool), !.
% agy's per-turn run folders (agentbus-agy-* in the temp folder, one file holds
% the turn token) are read, edited or named by no agent.
feature_rule(tools, _, tool(_, Info), deny, 'secret_path/1') :-
    agy_path(Info, Path),
    atom(Path),
    sub_atom(Path, _, _, _, 'agentbus-agy-'), !.
% The human's own Claude Code notes (<config>/projects/*/memory/) are never
% read by an agent; part 2 offers them read-only through a tool (ADR 0149).
feature_rule(tools, _, tool(Tool, read(Path, _)), deny, 'claude_memory_path/1') :-
    opened_path(Path, Read), atom(Read), Read \== none,
    claude_memory_read(Tool, Read), !.
feature_rule(tools, _, tool(_, bash(Raw, _)), deny, 'claude_memory_path/1') :-
    shell_words(Raw, Words),
    member(Word, Words),
    claude_memory_text(Word), !.
% Held-out eval cases (a folder named evals-holdout) are read, searched or
% named by no agent; only the eval runner reads them (ADR 0162, 0167, lib/eval_holdout.pl).
feature_rule(tools, _, tool(_, read(Path, _)), deny, 'eval_holdout/1') :-
    opened_path(Path, Read),
    names_eval_holdout(Read), !.
feature_rule(tools, _, tool(_, bash(Raw, _)), deny, 'eval_holdout/1') :-
    names_eval_holdout(Raw), !.
% They sit in <data>/evals-holdout/ (ADR 0167): a search of the data folder
% names no evals-holdout and still reaches them.
feature_rule(tools, _, tool(_, read(Path, Dir)), deny, 'eval_holdout/1') :-
    opened_in(Path, Dir, Read, Under),
    searches_data_dir(Read, Under), !.
% A path the gate cannot tell for certain is neither read nor edited (ADR 0195).
feature_rule(tools, _, tool(_, read(_, _)), deny, 'path_unresolved/1') :-
    path_unresolved, !.
feature_rule(tools, _, tool(_, edit(_, _)), deny, 'path_unresolved/1') :-
    path_unresolved, !.
feature_rule(tools, _, tool(Name, _), allow, 'read_only_tool/1') :-
    read_only_tool(Name), !.
feature_rule(tools, _, tool(_, edit(Path, Dir)), D, 'edit_in_workspace/2') :- !,
    ( all_inside(Dir, Path) -> D = allow ; D = deny ).
feature_rule(tools, _, tool(_, bash(Raw, _)), deny, 'bash_simple/1') :-
    compound_shell(Raw), !.
% The shell would rewrite a word ({a,b}, $VAR, $'x'), so the words the rules
% read would not be the ones the program gets (ADR 0190).
feature_rule(tools, _, tool(_, bash(Raw, _)), deny, 'shell_expansion/1') :-
    shell_rewrite(Raw), !.
% An allowed git command stays what its prefix says: no option that writes a
% file or runs a program (ADR 0190, lib/git.pl).
feature_rule(tools, _, tool(_, bash(Raw, _)), deny, 'git_writes_or_runs/1') :-
    shell_words(Raw, Words),
    git_writes_or_runs(Words), !.
feature_rule(tools, _, tool(_, bash(Raw, _)), deny, 'secret_path/1') :-
    reads_tokens(Raw), !.
% A git command reads no file outside the repo (ADR 0195, lib/git.pl).
feature_rule(tools, _, tool(_, bash(Raw, _)), deny, 'git_reads_outside/1') :-
    shell_words(Raw, Words),
    git_reads_outside(Words), !.
% No wildcard of a git command may stand for an option (ADR 0195, lib/shell.pl).
feature_rule(tools, _, tool(_, bash(Raw, _)), deny, 'git_wildcard_option/1') :-
    shell_words(Raw, [git|_]),
    option_wildcard(Raw), !.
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

% The token folder, something in it, or a saved token by its name (ADR 0195).
token_path(Path) :-
    atom(Path),
    (   atom_concat(Path, '/', Folder),
        sub_atom(Folder, _, _, _, '/data/externals/')
    ;   sub_atom(Path, _, _, 0, '.token')
    ), !.

% A Grep reads what its globs match, ignored or not; with no glob only what
% the ignore rules leave. A Glob only lists names.
search_reaches_tokens('Grep') :-
    tokens_below(_, open), \+ search_glob(_).
search_reaches_tokens('Grep') :-
    tokens_below(First, _), search_glob(Glob), \+ misses_tokens(Glob, First).
search_reaches_tokens('Glob') :-
    tokens_below(_, _), search_glob(Glob),
    atomic_list_concat(Segments, '/', Glob),
    memberchk(externals, Segments).

% A glob that can match no saved token: its last part ends in text that no
% *.token file ends in, or it starts in another folder than the way to them
% ('' when that way is not told).
misses_tokens(Glob, _) :-
    atomic_list_concat(Segments, '/', Glob),
    last(Segments, Last),
    literal_tail(Last, Tail),
    Tail \== '',
    \+ sub_atom('.token', _, _, 0, Tail),
    \+ sub_atom(Tail, _, _, 0, '.token').
misses_tokens(Glob, First) :-
    First \== '',
    atomic_list_concat([Head, _|_], '/', Glob),
    \+ memberchk(Head, ['', '.', '..', First]),
    literal_tail(Head, Head).

% The end of a glob part after its last wildcard character.
literal_tail(Part, Tail) :-
    atom_chars(Part, Chars),
    reverse(Chars, Backwards),
    plain_chars(Backwards, Kept),
    reverse(Kept, TailChars),
    atom_chars(Tail, TailChars).

plain_chars([C|Cs], [C|Kept]) :-
    \+ memberchk(C, ['*', '?', '[', ']', '{', '}', '\\']), !,
    plain_chars(Cs, Kept).
plain_chars(_, []).

% A command naming the token folder or a token file, or a git search that
% reads outside what the repo tracks and ignores.
reads_tokens(Raw) :-
    shell_words(Raw, [git|Args]),
    ( memberchk(grep, Args) ; memberchk(diff, Args) ),
    member(Arg, Args),
    no_ignore_option(Arg), !.
reads_tokens(Raw) :-
    command_path(Raw, Path),
    atomic_list_concat(Parts, '/', Path),
    exclude(same_folder, Parts, Segments),
    token_segments(Segments), !.

% git takes a long option by a prefix of it.
no_ignore_option(Arg) :-
    atom(Arg),
    atom_length(Arg, N), N >= 6,
    member(Long, ['--no-index', '--no-exclude-standard']),
    sub_atom(Long, 0, _, _, Arg), !.

same_folder('').
same_folder('.').

token_segments(Segments) :- append(_, [data, externals|_], Segments), !.
token_segments(Segments) :-
    memberchk('..', Segments), memberchk(externals, Segments), !.
token_segments(Segments) :-
    Segments = [_, _|_],
    last(Segments, Last),
    sub_atom(Last, _, _, 0, '.token').

% A path or one word of a command naming <config>/projects/<project>/memory/.
% The config dir is not a fact, so match its usual `.claude` name; an encoded
% project name uses `-`, so `-home-u-memory-app` is not a memory folder. A
% Bash word is not normalised the way a read path is, so repeated and `./`
% slashes are collapsed here, and a shell glob or `$` in the segments after
% `.claude/` counts as naming memory (it can expand to it); `..` after
% `.claude/` too. Not covered: a glob or `$` inside `.claude` itself (ADR 0149).
claude_memory_text(T) :-
    atom(T),
    claude_collapse(T, N),
    sub_atom(N, _, _, After, '.claude/'),
    sub_atom(N, _, After, 0, Rest),
    atomic_list_concat([First|Later], '/', Rest),
    (   First == projects
    ;   claude_glob(First)
    ;   memberchk('..', [First|Later])
    ),
    member(Seg, Later),
    (   sub_atom(Seg, 0, _, _, memory)
    ;   claude_glob(Seg),
        \+ sub_atom(N, _, _, _, '/tool-results')
    ), !.

% T with every `//` and `/./` made a single `/`.
claude_collapse(T, N) :-
    (   atomic_list_concat(Parts, '//', T), Parts = [_, _|_]
    ;   atomic_list_concat(Parts, '/./', T), Parts = [_, _|_]
    ), !,
    atomic_list_concat(Parts, '/', T1),
    claude_collapse(T1, N).
claude_collapse(T, T).

claude_glob(Seg) :-
    sub_atom(Seg, _, 1, _, C),
    memberchk(C, ['*', '?', '[', '{', '$']), !.

% Read, LS, NotebookRead and an absolute Glob pattern name the memory folder
% itself; Grep and Glob also reach it from `.claude` through their own
% pattern, so a search rooted at `.claude` or `.claude/projects` is denied
% unless it is in tool-results. Other `.claude` folders (skills, plugins, a
% repo's own) stay searchable.
claude_memory_read(_, Path) :-
    claude_memory_text(Path), !.
claude_memory_read(Tool, Path) :-
    memberchk(Tool, ['Grep', 'Glob']),
    claude_collapse(Path, N),
    (   sub_atom(N, _, _, _, '/.claude/projects')
    ;   sub_atom(N, _, _, 0, '/.claude')
    ;   sub_atom(N, _, _, 0, '/.claude/')
    ),
    \+ sub_atom(N, _, _, _, '/tool-results').

% Claude Code tools that reach the internet; allowed only with web: true.
web_tool('WebSearch').
web_tool('WebFetch').

% A non-empty squashed command equal to an allowed prefix or starting with
% it plus a space (whole words: ls does not allow lsof).
bash_ok(Agent, Cmd) :-
    Cmd \== '',
    bash_prefix(Agent, Prefix),
    (   Cmd == Prefix
    ;   atom_concat(Prefix, ' ', Head),
        sub_atom(Cmd, 0, _, _, Head)
    ), !.
