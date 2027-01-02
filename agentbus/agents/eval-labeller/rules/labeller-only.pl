% The eval labeller reads one item blind and answers (ADR 0083 restrict-only):
% the allowed list is the whole policy, so it cannot message, delegate,
% remember, report, ask, write or call another evals tool. It reads only inside
% the folder its turn runs in, whatever repo that is, and never the server's
% data, eval cases, or notes holding findings or expected answers, neither as
% files nor through git history. Paths are judged below that folder, so a
% checkout that itself sits under a data/ folder stays readable.
restrict(Action, deny, labeller_only) :-
    \+ ( labeller_may(Action), \+ leads_outside(Action) ).

% A symlink is judged where it leads too.
leads_outside(tool(Tool, read(_, Dir))) :-
    real_path(Real),
    ( real_dir(Under) -> true ; Under = Dir ),
    \+ labeller_may(tool(Tool, read(Real, Under))).

labeller_may(get_label_item(_)).
labeller_may(submit_label(_)).
labeller_may(turn).
labeller_may(tool('ToolSearch', _)).
% A Claude agent's agentbus call is also judged under its MCP name, before the
% action itself.
labeller_may(tool(Name, _)) :-
    memberchk(Name, ['mcp__agentbus__get_label_item',
                     'mcp__agentbus__submit_label']).
labeller_may(tool('Read',read(Path, Dir))) :-
    below(Dir, Path, Segs),
    \+ hidden(Segs).
% Grep and Glob also get the pattern appended to Path, and a pattern with no
% slash matches a file name at any depth.
labeller_may(tool(Tool, read(Path, Dir))) :-
    memberchk(Tool, ['Grep', 'Glob']),
    below(Dir, Path, Segs),
    searchable(Segs),
    \+ name_filter_over_hidden(Segs),
    % Grep splits its glob on spaces and commas into patterns not judged here.
    \+ (member(S, Segs), member(C, [' ', ',']), sub_atom(S, _, _, _, C)).
labeller_may(tool('Bash', bash(Raw, _))) :-
    % The shell expands `$` and `{` into words these rules never saw, and drops
    % what follows `#`, so a listed option there would not reach git.
    \+ (member(C, ['$', '{', '#']), sub_atom(Raw, _, _, _, C)),
    shell_words(Raw, [git, Command|Args]),
    git_reads(Command, Args).

% Path relative to Dir, as segments; fails when it is outside.
below(Dir, Path, Segs) :-
    atom(Dir), Dir \== none, atom(Path),
    (   Path == Dir
    ->  Segs = []
    ;   atom_concat(Dir, '/', Prefix),
        atom_concat(Prefix, Rel, Path),
        segments(Rel, Segs)
    ).

segments(Rel, Segs) :-
    atomic_list_concat(Parts, '/', Rel),
    findall(P, (member(P, Parts), P \== '', P \== '.'), Segs).

% What is never read: the server's data and any database, the human's notes,
% held-out and eval case folders of agents and teams, and the research and plan
% notes about evals.
hidden(Segs) :-
    member(S, Segs),
    memberchk(S, [data, 'evals-holdout', '.claude', '..']), !.
hidden(Segs) :-
    member(S, Segs),
    member(End, ['.db', '.db-wal', '.db-shm']),
    sub_atom(S, _, _, 0, End), !.
hidden(Segs) :-
    append(_, [docs, research, evals|_], Segs), !.
hidden(Segs) :-
    append(_, [docs, plan, 'evals-labelling'|_], Segs), !.
hidden(Segs) :-
    append(_, [Top, _|Rest], Segs),
    memberchk(Top, [agents, teams]),
    memberchk(evals, Rest), !.

% A folder with something hidden below it: a search or a diff of it reaches it.
holder([]).
holder(Segs) :-
    last(Segs, Last),
    memberchk(Last, [agentbus, agents, teams, plugins, docs]).
holder(Segs) :-
    append(_, [Top, _], Segs),
    memberchk(Top, [agents, teams, plugins]).
holder(Segs) :-
    append(_, [docs, Sub], Segs),
    memberchk(Sub, [research, plan]).

% What is searched starts at the literal segments before the first glob.
searchable(Segs) :-
    \+ hidden(Segs),
    literal_prefix(Segs, Prefix),
    \+ holder(Prefix).

literal_prefix([S|Ss], [S|Prefix]) :-
    \+ has_glob(S), !,
    literal_prefix(Ss, Prefix).
literal_prefix(_, []).

% `!` negates a Grep glob, which then matches nearly everything.
has_glob(S) :-
    member(C, ['*', '?', '[', '{', '!']),
    sub_atom(S, _, _, _, C), !.

name_filter_over_hidden(Segs) :-
    append(Parent, [Name], Segs),
    sub_atom(Name, Before, _, _, '.'), Before > 0,
    holder(Parent), !.

% git log without patches; git show of names, of one file as it was, or of the
% diff of named paths; git grep in named paths. Options are listed, so one that
% prints patches, writes a file or runs a program is denied.
git_reads(log, Args) :-
    forall(member(A, Args), (is_option(A) -> log_option(A) ; true)).
git_reads(show, Args) :-
    append(Before, ['--'|Paths], Args), !,
    Paths \== [],
    forall(member(A, Before), show_word(A)),
    forall(member(P, Paths), safe_pathspec(P)).
git_reads(show, Args) :-
    forall(member(A, Args), show_word(A)),
    (   member(Option, Args), no_patch(Option)
    ->  true
    ;   exclude(is_option, Args, Revs),
        Revs \== [],
        forall(member(R, Revs), sub_atom(R, _, _, _, ':'))
    ).
git_reads(grep, Args) :-
    append(Before, ['--'|Paths], Args), !,
    Paths \== [],
    grep_words(Before, Words, Explicit),
    % Without -e the first word is the pattern. A tree such as HEAD:docs would
    % move where the paths start, so no revision holds a colon.
    (   Explicit == true -> Revs = Words ; Words = [_|Revs] ),
    \+ (member(R, Revs), sub_atom(R, _, _, _, ':')),
    forall(member(P, Paths), safe_pathspec(P)).

is_option(A) :- sub_atom(A, 0, _, _, '-').

log_option(A) :-
    memberchk(A, ['--', '-n', '--oneline', '--stat', '--shortstat', '--numstat',
                  '--name-only', '--name-status', '--graph', '--all',
                  '--reverse', '--merges', '--no-merges', '--first-parent',
                  '--follow', '--decorate', '--no-decorate',
                  '--abbrev-commit']), !.
log_option(A) :-
    member(P, ['--format=', '--pretty=', '--max-count=', '--since=',
               '--until=', '--author=', '--grep=', '--date=']),
    sub_atom(A, 0, _, _, P), !.
log_option(A) :-
    ( atom_concat('-n', Digits, A) -> true ; atom_concat('-', Digits, A) ),
    atom_number(Digits, N), integer(N).

no_patch(A) :-
    memberchk(A, ['--stat', '--shortstat', '--numstat', '--name-only',
                  '--name-status', '--no-patch', '-s']).

% A word before `--`: a listed option, or a revision, whose path (in
% `rev:path`, which prints the file) is not hidden. `:/text` names a commit.
show_word(A) :-
    is_option(A), !,
    (   no_patch(A)
    ;   memberchk(A, ['--oneline', '--no-decorate', '--abbrev-commit'])
    ;   sub_atom(A, 0, _, _, '--format=')
    ;   sub_atom(A, 0, _, _, '--pretty=')
    ), !.
show_word(A) :-
    \+ sub_atom(A, 0, _, _, ':'),
    (   sub_atom(A, Before, 1, After, ':')
    ->  Start is Before + 1,
        sub_atom(A, Start, After, 0, Path),
        segments(Path, Segs),
        \+ hidden(Segs)
    ;   true
    ), !.

grep_words([], [], _).
grep_words(['-e', _|T], Words, true) :- !,
    grep_words(T, Words, true).
grep_words([A|T], Words, Explicit) :-
    is_option(A), !,
    grep_option(A),
    grep_words(T, Words, Explicit).
grep_words([A|T], [A|Words], Explicit) :-
    grep_words(T, Words, Explicit).

grep_option(A) :-
    memberchk(A, ['--line-number', '--ignore-case', '--word-regexp',
                  '--fixed-strings', '--extended-regexp', '--count',
                  '--files-with-matches', '--name-only', '--heading',
                  '--break']), !.
grep_option(A) :-
    atom_concat('-', Flags, A),
    atom_chars(Flags, [F|Rest]),
    (   memberchk(F, ['A', 'B', 'C'])
    ->  forall(member(D, Rest), char_type(D, digit))
    ;   forall(member(C, [F|Rest]),
               memberchk(C, [n, i, w, l, c, h, o, p, v, 'E', 'F', 'G', 'P',
                             'I', 'W']))
    ).

% Relative to the folder, with no pathspec magic such as `:(top)`.
safe_pathspec(P) :-
    \+ sub_atom(P, 0, _, _, ':'),
    \+ sub_atom(P, 0, _, _, '/'),
    segments(P, Segs),
    searchable(Segs).
