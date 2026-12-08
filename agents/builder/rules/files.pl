% rm and cp change files only inside the worktree, and curl only downloads
% (ADR 0089). The venv's python can do anything, so these guard against
% mistakes, not against a hostile agent.
restrict(tool(_, bash(_, Cmd)), deny, rm_in_worktree) :-
    atomic_list_concat(Words, ' ', Cmd),
    Words = [rm|Args],
    member(A, Args),
    \+ sub_atom(A, 0, 1, _, '-'),
    outside(A), !.
% cp writes to its last argument; it may copy in from anywhere.
restrict(tool(_, bash(_, Cmd)), deny, cp_in_worktree) :-
    atomic_list_concat(Words, ' ', Cmd),
    Words = [cp|Args],
    last(Args, Dest),
    outside(Dest), !.
restrict(tool(_, bash(_, Cmd)), deny, curl_download_only) :-
    atomic_list_concat(Words, ' ', Cmd),
    Words = [curl|Args],
    member(A, Args),
    (   sends(A)
    ;   \+ sub_atom(A, 0, 1, _, '-'),
        \+ url(A),
        outside(A)
    ), !.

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

% Flags that send data or change the method.
sends(A) :-
    member(Long, ['--data', '--json', '--form', '--upload', '--request', '--config']),
    sub_atom(A, 0, _, _, Long), !.
sends(A) :-
    sub_atom(A, 0, 1, _, '-'),
    \+ sub_atom(A, 0, 2, _, '--'),
    member(C, [d, 'F', 'T', 'X', 'K']),
    sub_atom(A, _, 1, _, C), !.
