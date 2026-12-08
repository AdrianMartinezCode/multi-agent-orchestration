% The data curator writes only the label guide, split manifest and checks, ml/curation/, and its notes under runs/.
% Hands no task on (ADR 0087).
restrict(tool(_, edit(Path, Dir)), deny, own_area) :-
    \+ ( Dir \== none,
          member(Sub, ['/ml/curation', '/runs']),
          atom_concat(Dir, Sub, Area),
          inside(Area, Path) ).
restrict(create_task(_, _), deny, no_delegation).

% Commits run the repo's hooks: no --no-verify or -n, in any spelling.
restrict(tool(_, bash(_, Cmd)), deny, no_verify_skip) :-
    sub_atom(Cmd, 0, _, _, 'git commit'),
    atomic_list_concat(Words, ' ', Cmd),
    member(W, Words),
    skips_hooks(W), !.

skips_hooks('--no-verify').
skips_hooks(W) :-
    sub_atom(W, 0, 1, _, '-'),
    \+ sub_atom(W, 0, 2, _, '--'),
    sub_atom(W, _, 1, _, n).
