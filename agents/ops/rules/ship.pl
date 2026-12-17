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
    shell_words(Cmd, Words),
    member(W, Words),
    names_repo(W), !.

% --repo or -R in any spelling: --repo o/r, --repo=o/r, -R o/r, -Ro/r, -R=o/r.
names_repo('--repo').
names_repo('-R').
names_repo(W) :- sub_atom(W, 0, _, _, '--repo=').
names_repo(W) :- sub_atom(W, 0, 2, _, '-R').

% git push origin <src>:claude/<name> or git push origin claude/<name>.
ship_push(Cmd) :-
    atomic_list_concat([git, push, origin, Ref], ' ', Cmd),
    (   atomic_list_concat([Src, Dst], ':', Ref)
    ->  Src \== '', \+ sub_atom(Src, 0, 1, _, '+')
    ;   Dst = Ref
    ),
    claude_branch(Dst).

% gh pr merge <n> --merge|--squash [--delete-branch], nothing else. The pull
% request is a number, not a URL, a branch or a flag.
safe_merge(Cmd) :-
    atomic_list_concat([gh, pr, merge, Number | Flags], ' ', Cmd),
    positive_integer(Number),
    Flags \== [],
    forall(member(F, Flags), memberchk(F, ['--merge', '--squash', '--delete-branch'])),
    ( memberchk('--merge', Flags) ; memberchk('--squash', Flags) ).

% ASCII digits only, and not zero.
positive_integer(Atom) :-
    atom_codes(Atom, Codes),
    Codes \== [],
    forall(member(C, Codes), between(48, 57, C)),
    atom_number(Atom, N),
    N > 0.
