% Git helpers and library rules (ADR 0147).
:- multifile lib_restrict/5.

% uses(no_verify_skip): a commit or a merge runs the repo's hooks, with no
% --no-verify or (commit only) -n in any spelling. The words are read as a
% shell reads them. Any word that is --no-v ... --no-verify is denied; the
% short -n is read only in flags, so the value of -m, --message, -F, --file,
% -C, -c or -t is never a short flag. In git merge -n only hides the stat.
lib_restrict(no_verify_skip, _, tool(_, bash(_, Cmd)), deny, no_verify_skip) :-
    shell_words(Cmd, Words),
    git_call(Words, _, Sub, Args),
    skips_hooks(Sub, Args), !.

skips_hooks(commit, Args) :- commit_skips_hooks(Args).
skips_hooks(merge, Args) :- member(W, Args), long_no_verify(W), !.

% git_call(+Words, -Globals, -Sub, -Args): the words of a git command cut into
% the options before the subcommand, the subcommand (none if there is none)
% and the words after it.
git_call([git|Words], Globals, Sub, Args) :-
    git_globals(Words, Globals, Sub, Args).

git_globals([], [], none, []).
git_globals([W|Ws], [W|Globals], Sub, Args) :-
    sub_atom(W, 0, 1, _, '-'), !,
    (   git_global_value(W), Ws = [_|Rest] -> true ; Rest = Ws ),
    git_globals(Rest, Globals, Sub, Args).
git_globals([Sub|Args], [], Sub, Args).

% The options before the subcommand whose value is the next word.
git_global_value('-C').
git_global_value('-c').
git_global_value('--git-dir').
git_global_value('--work-tree').
git_global_value('--namespace').
git_global_value('--super-prefix').
git_global_value('--config-env').
git_global_value('--attr-source').
git_global_value('--shallow-file').

% git_writes_or_runs(+Words): a git command has an option that writes a file or
% runs a program (ADR 0190). Before the subcommand: config for this run, or
% another folder of git programs. After it: git_power_option/2 in any git
% command, and -O (open in a pager) in git grep. commit, merge and tag have
% none of them and carry free text, so their words are not read. When it is
% not sure that a word is a value, it reads it as an option.
git_writes_or_runs(Words) :-
    git_call(Words, Globals, _, _),
    member(W, Globals),
    git_config_option(W), !.
git_writes_or_runs(Words) :-
    git_call(Words, _, Sub, Args),
    \+ memberchk(Sub, [commit, merge, tag]),
    git_option_words(Sub, Args, Options),
    member(W, Options),
    git_power_word(Sub, W), !.

git_config_option('-c').
git_config_option(W) :-
    option_name(W, Name),
    memberchk(Name, ['--config-env', '--exec-path']).

% The long options that write a file or run a program, with the shortest
% spelling denied: git takes any unambiguous beginning of an option's name.
git_power_option('--output', '--o').
git_power_option('--output-directory', '--output-d').
git_power_option('--open-files-in-pager', '--o').
git_power_option('--ext-diff', '--ext').
git_power_option('--textconv', '--textc').
git_power_option('--upload-pack', '--u').
git_power_option('--receive-pack', '--rec').
git_power_option('--exec', '--e').

git_power_word(_, W) :-
    sub_atom(W, 0, _, _, '--'),
    option_name(W, Name),
    (   git_power_option(Full, Shortest),
        sub_atom(Full, 0, _, _, Name),
        sub_atom(Name, 0, _, _, Shortest)
    ;   has_glob(Name)
    ), !.
git_power_word(Sub, W) :-
    short_power_flag(Sub, Power),
    short_flags(W, Flags),
    member(C, Flags),
    (   short_value_flag(Sub, C) -> !, fail
    ;   memberchk(C, [Power, '*', '?', '['])
    ), !.

% The short flag of a git command that writes a file or runs a program.
short_power_flag(grep, 'O').
short_power_flag(rebase, x).
short_power_flag(archive, o).
short_power_flag('format-patch', o).

% The short flags whose value is the rest of the word, per command: what
% follows them is not a flag.
short_value_flag(grep, C) :- grep_value_flag(C).
short_value_flag(rebase, C) :- memberchk(C, [s, 'X', 'C', 'S']).
short_value_flag('format-patch', C) :-
    memberchk(C, [v, l, 'B', 'C', 'G', 'I', 'M', 'O', 'S', 'U']).

% --name=value or --name: the name.
option_name(W, Name) :-
    (   sub_atom(W, Before, 1, _, '=')
    ->  sub_atom(W, 0, Before, _, Name)
    ;   Name = W
    ).

% A glob in an option's name can expand to a file named like an option.
has_glob(Name) :-
    sub_atom(Name, _, 1, _, C),
    memberchk(C, ['*', '?', '[']), !.

% The short flags of git grep whose value is the rest of the word.
grep_value_flag(e).
grep_value_flag(f).
grep_value_flag(m).
grep_value_flag('A').
grep_value_flag('B').
grep_value_flag('C').

% The words that may be options: without the pattern after a leading -e of git
% grep, and up to a `--` that no option can take as its value.
git_option_words(grep, Args, Options) :- !,
    drop_patterns(Args, Rest),
    before_dashes(grep, Rest, Options).
git_option_words(Sub, Args, Options) :- before_dashes(Sub, Args, Options).

before_dashes(_, ['--'|_], []) :- !.
before_dashes(Sub, Args, Options) :- before_dashes_(Args, Sub, Options).

before_dashes_([], _, []).
before_dashes_([W, '--'|_], Sub, [W]) :- takes_no_next_word(Sub, W), !.
before_dashes_([W|Ws], Sub, [W|Os]) :- before_dashes_(Ws, Sub, Os).

% A word that cannot take the next one as its value: one that is no option, or
% a cluster of git grep flags without a value.
takes_no_next_word(_, W) :- \+ sub_atom(W, 0, 1, _, '-'), !.
takes_no_next_word(grep, W) :-
    short_flags(W, [F|Flags]),
    grep_plain([F|Flags]).

% Only while every word so far is a cluster of flags without a value or a -e
% with its pattern: after any other option a -e could itself be a value.
drop_patterns([W, _|Ws], Rest) :-
    short_flags(W, Flags),
    append(Plain, [e], Flags),
    grep_plain(Plain), !,
    drop_patterns(Ws, Rest).
drop_patterns([W|Ws], [W|Rest]) :-
    short_flags(W, Flags),
    Flags \== [],
    grep_plain(Flags), !,
    drop_patterns(Ws, Rest).
drop_patterns(Ws, Ws).

grep_plain(Flags) :-
    atom_chars('niwvlLchHaIropWqzEGFP', Known),
    forall(member(F, Flags), memberchk(F, Known)).

% git_reads_outside(+Words): a git command would read a file outside the repo
% (ADR 0195). It never asks what role a word has, so an option it does not know
% changes nothing: in diff, blame, fetch and ls-files every word is judged. The
% other subcommands carry free text, so their words are judged only when one of
% them could be an option that names a file to read.
git_reads_outside(Words) :-
    git_call(Words, _, Sub, Args),
    (   memberchk(Sub, [diff, blame, fetch, 'ls-files'])
    ->  true
    ;   member(Option, Args), names_file(Sub, Option)
    ),
    !,
    member(W, Args),
    word_path(W, Path),
    (   leaves_repo(Path)
    ;   Sub == fetch, sub_atom(Path, 0, _, _, 'file:')
    ), !.

% A word, and what it may carry as a value: after a = of an option, or after
% the letters of short flags.
word_path(W, W).
word_path(W, Value) :-
    sub_atom(W, 0, 1, _, '-'),
    sub_atom(W, _, 1, After, '='),
    sub_atom(W, _, After, 0, Value).
word_path(W, Value) :-
    cluster(W, Letters),
    length(Letters, N),
    Start is N + 1,
    sub_atom(W, Start, _, 0, Value).

% -F, -t, -X, -f or -O among short flags (-F of the search commands is
% --fixed-strings), the beginning of one of the long names, or a glob that
% could become either (a word with a space in it is text, such as a list in a
% message).
names_file(Sub, W) :-
    cluster(W, Letters),
    member(C, Letters),
    memberchk(C, ['F', t, 'X', f, 'O']),
    \+ ( C == 'F', memberchk(Sub, [grep, log, show]) ), !.
names_file(_, W) :-
    atom_concat('--', Long, W),
    option_name(Long, Name),
    Name \== '',
    member(Full, [file, template, 'pathspec-from-file', 'exclude-from']),
    sub_atom(Full, 0, _, _, Name), !.
names_file(_, W) :-
    sub_atom(W, 0, 1, _, '-'),
    option_name(W, Name),
    \+ sub_atom(Name, _, _, _, ' '),
    has_glob(Name).

% The letters and digits after the - of short flags.
cluster(W, Letters) :-
    short_flags(W, Flags),
    leading_alnum(Flags, Letters).

leading_alnum([C|Cs], [C|Letters]) :-
    char_type(C, alnum), !,
    leading_alnum(Cs, Letters).
leading_alnum(_, []).

% A path that is absolute (but for /dev/null), under a home folder or with a
% .. part, also one a wildcard can expand to.
leaves_repo(Path) :-
    Path \== '/dev/null',
    sub_atom(Path, 0, 1, _, C),
    memberchk(C, ['/', '~']), !.
leaves_repo(Path) :-
    atomic_list_concat(Parts, '/', Path),
    member(Part, Parts),
    parent_part(Part), !.

% The shell matches a leading dot only with a literal one.
parent_part('..').
parent_part(Part) :-
    sub_atom(Part, 0, 1, _, '.'),
    has_glob(Part),
    (   sub_atom(Part, 0, _, _, '.[')
    ->  true
    ;   \+ sub_atom(Part, _, _, _, '['),
        wildcard_match(Part, '..')
    ).

% A branch an agent may push to: claude/ and a name, as a plain ref.
claude_branch(B) :-
    atom_concat('claude/', Name, B),
    Name \== '',
    \+ sub_atom(B, _, _, _, ':'),
    \+ sub_atom(B, _, _, _, '..'),
    \+ sub_atom(B, 0, 1, _, '+').

% Some word of a git commit skips the repo's hooks. The long spelling is read
% in every word, values included: a flag may take a value in a way this file
% does not know, and a word that is --no-verify is not worth the risk (a
% message that is exactly that word is denied too). The short -n is read only
% in words that are flags: a flag that takes a value passes over the word that
% follows it.
commit_skips_hooks(Words) :-
    member(W, Words),
    long_no_verify(W), !.
commit_skips_hooks(Words) :-
    short_n(Words).

% --no-verify, or git's shorter spellings of it (--no-v, --no-verif).
long_no_verify(W) :-
    sub_atom(W, 0, _, _, '--no-v'),
    sub_atom('--no-verify', 0, _, _, W).

short_n([W|Ws]) :-
    (   short_flags(W, Flags),
        before_value(Flags, Before),
        memberchk(n, Before)
    ->  true
    ;   takes_value(W)
    ->  Ws = [_|Rest],
        short_n(Rest)
    ;   short_n(Ws)
    ).

% A flag whose value is the next word: -m, --message, -F, --file, -C, -c, -t,
% or a cluster whose first value flag is its last letter (such as -am). In -mF
% the first value flag, m, takes the rest of the word, so no next word is a
% value; likewise -C:/m gives :/m to -C.
takes_value('--message').
takes_value('--file').
takes_value(W) :-
    short_flags(W, Flags),
    before_value(Flags, Before),
    append(Before, [Value], Flags),
    value_flag(Value).

% The short flags of git commit that take a value: -m message, -F file,
% -C and -c commit, -t template file.
value_flag(m).
value_flag('F').
value_flag('C').
value_flag(c).
value_flag(t).

short_flags(W, Flags) :-
    sub_atom(W, 0, 1, _, '-'),
    \+ sub_atom(W, 0, 2, _, '--'),
    sub_atom(W, 1, _, 0, Letters),
    atom_chars(Letters, Flags).

% The flags of a cluster up to its first value flag: what follows -m, -F, -C,
% -c or -t in the same word is the value.
before_value([], []).
before_value([C|_], []) :- value_flag(C), !.
before_value([C|Cs], [C|Bs]) :- before_value(Cs, Bs).
