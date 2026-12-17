% Git helpers and library rules (ADR 0147).
:- multifile lib_restrict/5.

% uses(no_verify_skip): a commit runs the repo's hooks, with no --no-verify or
% -n in any spelling. The words are read as a shell reads them. Any word that
% is --no-v ... --no-verify is denied; the short -n is read only in flags, so
% the value of -m, --message, -F, --file, -C, -c or -t is never a short flag.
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

% Some word of a git commit skips the repo's hooks. The long spelling is read
% in every word, values included: a flag may take a value in a way this file
% does not know, and a word that is --no-verify is not worth the risk (a
% message that is exactly that word is denied too). The short -n is read only
% in words that are flags: a flag that takes a value passes over the word that
% follows it.
commit_skips_hooks(Words) :-
    member(W, Words),
    long_no_verify(W), !.
commit_skips_hooks(Words) :-
    short_n(Words).

% --no-verify, or git's shorter spellings of it (--no-v, --no-verif).
long_no_verify(W) :-
    sub_atom(W, 0, _, _, '--no-v'),
    sub_atom('--no-verify', 0, _, _, W).

short_n([W|Ws]) :-
    (   short_flags(W, Flags),
        before_value(Flags, Before),
        memberchk(n, Before)
    ->  true
    ;   takes_value(W)
    ->  Ws = [_|Rest],
        short_n(Rest)
    ;   short_n(Ws)
    ).

% A flag whose value is the next word: -m, --message, -F, --file, -C, -c, -t,
% or a cluster whose first value flag is its last letter (such as -am). In -mF
% the first value flag, m, takes the rest of the word, so no next word is a
% value; likewise -C:/m gives :/m to -C.
takes_value('--message').
takes_value('--file').
takes_value(W) :-
    short_flags(W, Flags),
    before_value(Flags, Before),
    append(Before, [Value], Flags),
    value_flag(Value).

% The short flags of git commit that take a value: -m message, -F file,
% -C and -c commit, -t template file.
value_flag(m).
value_flag('F').
value_flag('C').
value_flag(c).
value_flag(t).

short_flags(W, Flags) :-
    sub_atom(W, 0, 1, _, '-'),
    \+ sub_atom(W, 0, 2, _, '--'),
    sub_atom(W, 1, _, 0, Letters),
    atom_chars(Letters, Flags).

% The flags of a cluster up to its first value flag: what follows -m, -F, -C,
% -c or -t in the same word is the value.
before_value([], []).
before_value([C|_], []) :- value_flag(C), !.
before_value([C|Cs], [C|Bs]) :- before_value(Cs, Bs).
