% Git helpers and library rules (ADR 0147).
:- multifile lib_restrict/5.

% uses(no_verify_skip): a commit runs the repo's hooks, with no --no-verify or
% -n in any spelling.
lib_restrict(no_verify_skip, _, tool(_, bash(_, Cmd)), deny, no_verify_skip) :-
    sub_atom(Cmd, 0, _, _, 'git commit'),
    atomic_list_concat(Words, ' ', Cmd),
    member(W, Words),
    skips_hooks(W), !.

% A branch an agent may push to: claude/ and a name, as a plain ref.
claude_branch(B) :-
    atom_concat('claude/', Name, B),
    Name \== '',
    \+ sub_atom(B, _, _, _, ':'),
    \+ sub_atom(B, _, _, _, '..'),
    \+ sub_atom(B, 0, 1, _, '+').

% A word of a git commit that skips the repo's hooks.
skips_hooks('--no-verify').
% A short-flag cluster with n, such as -n or -nm.
skips_hooks(W) :-
    sub_atom(W, 0, 1, _, '-'),
    \+ sub_atom(W, 0, 2, _, '--'),
    sub_atom(W, _, 1, _, n).
