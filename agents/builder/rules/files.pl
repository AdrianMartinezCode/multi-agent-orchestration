% rm and cp change files only inside the worktree, and curl only downloads
% (ADR 0089). The venv's python can do anything, so these guard against
% mistakes, not against a hostile agent.
% The words are read as a shell reads them, so "/etc/x" is /etc/x.
restrict(tool(_, bash(_, Cmd)), deny, rm_in_worktree) :-
    shell_words(Cmd, Words),
    Words = [rm|Args],
    member(A, Args),
    \+ sub_atom(A, 0, 1, _, '-'),
    outside(A), !.
% cp writes to its target directory (-t DIR, --target-directory=DIR), else
% to its last argument that is no flag; it may copy in from anywhere.
restrict(tool(_, bash(_, Cmd)), deny, cp_in_worktree) :-
    shell_words(Cmd, Words),
    Words = [cp|Args],
    cp_dest(Args, Dest),
    outside(Dest), !.
% curl takes only the flags listed below, so every other one is denied (ADR 0089, 0195).
restrict(tool(_, bash(_, Cmd)), deny, curl_download_only) :-
    shell_words(Cmd, [curl|Args]),
    ( \+ curl_downloads(Args) ; curl_names_git_file(Args) ), !.

% -O takes the file's name from the URL, which may not be .git (ADR 0195). Any
% part of a URL counts, as curl drops a query, a last slash and dot parts.
curl_names_git_file(Args) :-
    member(Flag, Args),
    (   Flag == '--remote-name'
    ;   sub_atom(Flag, 0, 1, _, '-'),
        \+ sub_atom(Flag, 0, 2, _, '--'),
        sub_atom(Flag, _, _, _, 'O')
    ),
    member(Url, Args),
    url(Url),
    split_string(Url, "/\\?#", "", Parts),
    memberchk(".git", Parts), !.

% Where cp writes: the target directory when a flag names one, else the last
% argument that is no flag (all arguments after -- are none).
cp_dest(Args, Dest) :- cp_target(Args, Dest), !.
cp_dest(Args, Dest) :-
    cp_operands(Args, Operands),
    last(Operands, Dest).

% -t DIR, -tDIR, a cluster ending in t (-at DIR), --target-directory=DIR or
% DIR after it, and any prefix of the long flag (--target, --t), as getopt
% takes them. A cluster stops at S, whose value is the rest of the word.
cp_target([Flag, Dest|_], Dest) :- cp_target_flag(Flag, ''), !.
cp_target([Flag|_], Dest) :- cp_target_flag(Flag, Dest), Dest \== '', !.
cp_target([_|Args], Dest) :- cp_target(Args, Dest).

cp_target_flag(Flag, Value) :-
    sub_atom(Flag, 0, 2, _, '--'),
    sub_atom(Flag, 2, _, 0, Rest),
    (   sub_atom(Rest, Before, 1, After, '=')
    ->  sub_atom(Rest, 0, Before, _, Name),
        sub_atom(Rest, _, After, 0, Value)
    ;   Name = Rest, Value = ''
    ),
    Name \== '',
    sub_atom('target-directory', 0, _, _, Name).
cp_target_flag(Flag, Value) :-
    sub_atom(Flag, 0, 1, _, '-'),
    \+ sub_atom(Flag, 0, 2, _, '--'),
    sub_atom(Flag, 1, _, 0, Letters),
    atom_chars(Letters, Chars),
    cluster_target(Chars, ValueChars),
    atom_chars(Value, ValueChars).

cluster_target([t|Rest], Rest) :- !.
cluster_target(['S'|_], _) :- !, fail.
cluster_target([_|Chars], Rest) :- cluster_target(Chars, Rest).

cp_operands(Args, Operands) :-
    (   append(Before, ['--'|After], Args)
    ->  exclude(is_flag, Before, Kept),
        append(Kept, After, Operands)
    ;   exclude(is_flag, Args, Operands)
    ).

is_flag(A) :- sub_atom(A, 0, 1, _, '-').

% A path that may leave the worktree, or all of it.
outside(A) :- sub_atom(A, 0, 1, _, '/').
outside(A) :- sub_atom(A, 0, 1, _, '~').
outside(A) :- sub_atom(A, _, _, _, '..').
outside(A) :- sub_atom(A, _, _, _, '$').
outside(A) :- sub_atom(A, _, _, _, '*').
outside(A) :- memberchk(A, ['.', './']).
outside(A) :- atomic_list_concat(Parts, '/', A), memberchk('.git', Parts).

url(A) :- sub_atom(A, 0, _, _, 'https://').
url(A) :- sub_atom(A, 0, _, _, 'http://').

% Every argument is a download flag with its value, or a URL.
curl_downloads([]).
curl_downloads([A|Args]) :- curl_word(A, Args, Rest), !, curl_downloads(Rest).

curl_word(A, Args, Args) :-
    memberchk(A, ['--fail', '--silent', '--show-error', '--location',
                  '--head', '--remote-name']), !.
curl_word('--output', [File|Args], Args) :- !, curl_output(File).
curl_word(A, Args, Args) :-
    atom_concat('--output=', File, A), !, curl_output(File).
curl_word(A, [N|Args], Args) :-
    memberchk(A, ['--max-time', '--retry']), !, number_word(N).
curl_word(A, Args, Rest) :-
    atom_concat('-', Letters, A), Letters \== '', !,
    atom_chars(Letters, Chars),
    curl_cluster(Chars, Args, Rest).
curl_word(A, Args, Args) :- url(A), \+ curl_pattern(A).

% Short flags glued together; -o and -m take the rest, or the next word.
curl_cluster([], Args, Args).
curl_cluster([C|Cs], Args, Rest) :-
    memberchk(C, [f, s, 'S', 'L', 'I', 'O']), !,
    curl_cluster(Cs, Args, Rest).
curl_cluster([o], [File|Args], Args) :- !, curl_output(File).
curl_cluster([o|Cs], Args, Args) :- !, atom_chars(File, Cs), curl_output(File).
curl_cluster([m], [N|Args], Args) :- !, number_word(N).
curl_cluster([m|Cs], Args, Args) :- atom_chars(N, Cs), number_word(N).

number_word(N) :- number(N), !.
number_word(N) :- atom_number(N, _).

% Where curl writes: inside the worktree, and with no `#`, which curl fills
% from the URL.
curl_output(File) :-
    \+ outside(File),
    \+ sub_atom(File, _, _, _, '#').

% curl fills {} and [] in a URL itself, so the URL it opens would not be the
% one written.
curl_pattern(A) :-
    member(C, ['{', '}', '[', ']']),
    sub_atom(A, _, _, _, C), !.
