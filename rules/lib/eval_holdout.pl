% Held-out eval cases live in <data>/evals-holdout/<target>/ (ADR 0162 §4, moved out of
% the checkout by ADR 0167). The eval runner reads them in code, no agent does.
% rules/features/tools.pl denies every agent a read, search or command that names the
% folder (eval_holdout/1), the way ml-heldout is kept (ADR 0087), and a search of the
% server data folder that would reach it without naming it (searches_data_dir/2).

names_eval_holdout(Text) :-
    atom(Text),
    sub_atom(Text, _, _, _, 'evals-holdout').

% Path is the server data folder, or a glob below it that starts a recursive
% search (`<data>/**`). The gate does not know the server root, so the data
% folder is told by the agent's workspace Dir: a folder named data that Dir is
% inside (the agent runs in <data>/worktrees/x), or Dir/data when Dir is not
% itself a worktree. A worktree's own data folder stays readable.
searches_data_dir(Path, Dir) :-
    atom(Path), atom(Dir), Dir \== none,
    sub_atom(Path, B, 5, After, '/data'),
    data_tail(Path, B, After),
    End is B + 5,
    sub_atom(Path, 0, End, _, DataDir),
    (   atom_concat(DataDir, '/', Inside),
        sub_atom(Dir, 0, _, _, Inside)
    ;   atom_concat(Dir, '/data', DataDir),
        \+ sub_atom(Dir, _, _, _, '/data/worktrees/')
    ), !.

% The path ends at data, or goes on with a glob in its next segment.
data_tail(_, _, 0) :- !.
data_tail(Path, B, _) :-
    Start is B + 5,
    sub_atom(Path, Start, 1, _, '/'),
    Next is Start + 1,
    sub_atom(Path, Next, _, 0, Rest),
    atomic_list_concat([Seg|_], '/', Rest),
    sub_atom(Seg, _, 1, _, C),
    memberchk(C, ['*', '?', '[', '{']), !.
