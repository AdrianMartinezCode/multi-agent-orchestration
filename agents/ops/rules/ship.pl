% Ops ships a reviewed branch of this repo (ADR 0091): it pushes an agent's
% branch to a claude/ branch, opens a pull request into main and merges it.
% Never with force, never another remote or repo, never as an admin.
restrict(tool(_, bash(_, Cmd)), deny, push_claude_only) :-
    sub_atom(Cmd, 0, _, _, 'git push'),
    \+ ship_push(Cmd).
restrict(tool(_, bash(_, Cmd)), deny, merge_safely) :-
    sub_atom(Cmd, 0, _, _, 'gh pr merge'),
    \+ safe_merge(Cmd).
restrict(tool(_, bash(_, Cmd)), deny, this_repo_only) :-
    sub_atom(Cmd, 0, _, _, 'gh '),
    atomic_list_concat(Words, ' ', Cmd),
    ( memberchk('--repo', Words) ; memberchk('-R', Words) ).

% git push origin <src>:claude/<name> or git push origin claude/<name>.
ship_push(Cmd) :-
    atomic_list_concat([git, push, origin, Ref], ' ', Cmd),
    (   atomic_list_concat([Src, Dst], ':', Ref)
    ->  Src \== '', \+ sub_atom(Src, 0, 1, _, '+')
    ;   Dst = Ref
    ),
    claude_branch(Dst).

claude_branch(B) :-
    atom_concat('claude/', Name, B),
    Name \== '',
    \+ sub_atom(B, _, _, _, ':'),
    \+ sub_atom(B, _, _, _, '..'),
    \+ sub_atom(B, 0, 1, _, '+').

% gh pr merge <n> --merge|--squash [--delete-branch], nothing else.
safe_merge(Cmd) :-
    atomic_list_concat([gh, pr, merge, _ | Flags], ' ', Cmd),
    Flags \== [],
    forall(member(F, Flags), memberchk(F, ['--merge', '--squash', '--delete-branch'])),
    ( memberchk('--merge', Flags) ; memberchk('--squash', Flags) ).
