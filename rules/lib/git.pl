% Git helpers and library rules (ADR 0147).
:- multifile lib_restrict/5.

% uses(no_verify_skip): a commit runs the repo's hooks, with no --no-verify or
% -n in any spelling. The words are read as a shell reads them, so the text of
% a message (the word after -m, --message, -F or --file) is never a flag.
lib_restrict(no_verify_skip, _, tool(_, bash(_, Cmd)), deny, no_verify_skip) :-
    sub_atom(Cmd, 0, _, _, 'git commit'),
    shell_words(Cmd, [_, _|Words]),
    commit_skips_hooks(Words), !.

% A branch an agent may push to: claude/ and a name, as a plain ref.
claude_branch(B) :-
    atom_concat('claude/', Name, B),
    Name \== '',
    \+ sub_atom(B, _, _, _, ':'),
    \+ sub_atom(B, _, _, _, '..'),
    \+ sub_atom(B, 0, 1, _, '+').

% Some word of a git commit skips the repo's hooks. A flag that takes a value
% passes over the word that follows it.
commit_skips_hooks([W|Ws]) :-
    (   skips_hooks(W)
    ->  true
    ;   takes_value(W)
    ->  Ws = [_|Rest],
        commit_skips_hooks(Rest)
    ;   commit_skips_hooks(Ws)
    ).

% A word that skips the hooks: --no-verify, or git's shorter spellings of it
% (--no-v, --no-verif), or a short-flag cluster with n before any value flag.
skips_hooks(W) :-
    sub_atom(W, 0, _, _, '--no-v'),
    sub_atom('--no-verify', 0, _, _, W).
skips_hooks(W) :-
    short_flags(W, Flags),
    before_value(Flags, Before),
    memberchk(n, Before).

% A flag whose value is the next word: -m, --message, -F, --file, or a
% cluster whose first value flag is its last letter (such as -am). In -mF the
% first value flag, m, takes the rest of the word, so no next word is a value.
takes_value('--message').
takes_value('--file').
takes_value(W) :-
    short_flags(W, Flags),
    before_value(Flags, Before),
    append(Before, [Value], Flags),
    memberchk(Value, [m, 'F']).

short_flags(W, Flags) :-
    sub_atom(W, 0, 1, _, '-'),
    \+ sub_atom(W, 0, 2, _, '--'),
    sub_atom(W, 1, _, 0, Letters),
    atom_chars(Letters, Flags).

% The flags of a cluster up to its first value flag: what follows -m or -F in
% the same word is the value.
before_value([], []).
before_value([C|_], []) :- memberchk(C, [m, 'F']), !.
before_value([C|Cs], [C|Bs]) :- before_value(Cs, Bs).
