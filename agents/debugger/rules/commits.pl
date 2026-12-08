% Commits run the repo's hooks: no --no-verify or -n, in any spelling.
% Work stays here: no tasks for other agents (ADR 0086).
restrict(tool(_, bash(_, Cmd)), deny, no_verify_skip) :-
    sub_atom(Cmd, 0, _, _, 'git commit'),
    atomic_list_concat(Words, ' ', Cmd),
    member(W, Words),
    skips_hooks(W), !.
restrict(create_task(_, _), deny, no_delegation).

skips_hooks('--no-verify').
% A short-flag cluster with n, such as -n or -nm.
skips_hooks(W) :-
    sub_atom(W, 0, 1, _, '-'),
    \+ sub_atom(W, 0, 2, _, '--'),
    sub_atom(W, _, 1, _, n).
