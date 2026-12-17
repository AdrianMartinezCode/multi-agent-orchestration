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
restrict(tool(_, bash(_, Cmd)), deny, curl_download_only) :-
    atomic_list_concat(Words, ' ', Cmd),
    Words = [curl|Args],
    member(A, Args),
    (   sends(A)
    ;   output_outside(A)
    ;   foreign_scheme(A)
    ;   \+ sub_atom(A, 0, 1, _, '-'),
        \+ url(A),
        outside(A)
    ), !.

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

% The file curl writes, glued to its flag: -o<path> and --output=<path>.
output_outside(A) :-
    sub_atom(A, 0, _, _, '--output='),
    sub_atom(A, 9, _, 0, Path),
    outside(Path).
output_outside(A) :-
    sub_atom(A, 0, 2, _, '-o'),
    sub_atom(A, 2, _, 0, Path),
    outside(Path).

% Any scheme but http and https (file://, ftp://, gopher://, in any case).
foreign_scheme(A) :-
    sub_atom(A, _, _, _, '://'),
    downcase_atom(A, Lower),
    \+ url(Lower).

% Flags that send data or change the method. curl takes a long flag by any
% unambiguous prefix, so --dat and --req count too.
sends(A) :-
    member(Long, ['--data', '--json', '--form', '--upload', '--request', '--config']),
    (   sub_atom(A, 0, _, _, Long)
    ;   atom_length(A, N), N > 2,
        sub_atom(A, 0, 2, _, '--'),
        sub_atom(Long, 0, _, _, A)
    ), !.
sends(A) :-
    sub_atom(A, 0, 1, _, '-'),
    \+ sub_atom(A, 0, 2, _, '--'),
    member(C, [d, 'F', 'T', 'X', 'K']),
    sub_atom(A, _, 1, _, C), !.
