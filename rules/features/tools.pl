% Claude Code's own tools: reads, edits, Bash, the web, subagents and skills.
:- discontiguous feature_rule/5.

% Outside callers' saved tokens (data/externals/<name>.token) are never read
% by an agent: with one it could act as that session (ADR 0094).
feature_rule(tools, _, tool(_, read(Path, _)), deny, 'secret_path/1') :-
    atom(Path), Path \== none,
    ( sub_atom(Path, _, _, _, '/data/externals/')
    ; sub_atom(Path, _, _, 0, '.token')
    ), !.
% agy's per-turn run folders (agentbus-agy-* in the temp folder, one file holds
% the turn token) are read, edited or named by no agent.
feature_rule(tools, _, tool(_, Info), deny, 'secret_path/1') :-
    agy_path(Info, Path),
    atom(Path),
    sub_atom(Path, _, _, _, 'agentbus-agy-'), !.
% The human's own Claude Code notes (<config>/projects/*/memory/) are never
% read by an agent; part 2 offers them read-only through a tool (ADR 0149).
feature_rule(tools, _, tool(Tool, read(Path, _)), deny, 'claude_memory_path/1') :-
    atom(Path), Path \== none,
    claude_memory_read(Tool, Path), !.
feature_rule(tools, _, tool(_, bash(Raw, _)), deny, 'claude_memory_path/1') :-
    shell_words(Raw, Words),
    member(Word, Words),
    claude_memory_text(Word), !.
% Held-out eval cases (a folder named evals-holdout) are read, searched or
% named by no agent; only the eval runner reads them (ADR 0162, 0167, lib/eval_holdout.pl).
feature_rule(tools, _, tool(_, read(Path, _)), deny, 'eval_holdout/1') :-
    names_eval_holdout(Path), !.
feature_rule(tools, _, tool(_, bash(Raw, _)), deny, 'eval_holdout/1') :-
    names_eval_holdout(Raw), !.
% They sit in <data>/evals-holdout/ (ADR 0167): a search of the data folder
% names no evals-holdout and still reaches them.
feature_rule(tools, _, tool(_, read(Path, Dir)), deny, 'eval_holdout/1') :-
    searches_data_dir(Path, Dir), !.
feature_rule(tools, _, tool(Name, _), allow, 'read_only_tool/1') :-
    read_only_tool(Name), !.
feature_rule(tools, _, tool(_, edit(Path, Dir)), D, 'edit_in_workspace/2') :- !,
    ( inside(Dir, Path) -> D = allow ; D = deny ).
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
