% The builder pushes only to claude/ branches, never with force (ADR 0089):
% git push origin claude/<name>, with -u or a HEAD: source at most.
restrict(tool(_, bash(_, Cmd)), deny, push_claude_only) :-
    sub_atom(Cmd, 0, _, _, 'git push'),
    \+ claude_push(Cmd).

claude_push(Cmd) :-
    atomic_list_concat(Words, ' ', Cmd),
    (   Words = [git, push, origin, Ref]
    ;   Words = [git, push, '-u', origin, Ref]
    ),
    (   atom_concat('HEAD:', Branch, Ref) -> true ; Branch = Ref ),
    claude_branch(Branch).
