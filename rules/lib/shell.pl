% Shell helpers.

% Shell syntax that chains, pipes, substitutes or redirects.
compound_shell(Raw) :-
    sub_atom(Raw, _, 1, _, C),
    memberchk(C, [';', '&', '|', '`', '<', '>', '\n']), !.
compound_shell(Raw) :-
    sub_atom(Raw, _, _, _, '$(').

% An unquoted `{`, `$'` or `$"`, or a variable unquoted or in double quotes:
% the shell rewrites that word before the command sees it (`.e{nv,x}` and an
% unset `$x.env` are `.env`), so its words do not say what it names.
shell_rewrite(Raw) :-
    atom_codes(Raw, Codes),
    rewrite_codes(Codes).

rewrite_codes([123|_]) :- !.
rewrite_codes([36, Q|_]) :- ( Q == 39 ; Q == 34 ), !.
rewrite_codes([36, C|_]) :- expands_after_dollar(C), !.
rewrite_codes([92, _|Cs]) :- !, rewrite_codes(Cs).
rewrite_codes([39|Cs]) :- !,
    sw_quoted(39, Cs, _, Rest),
    rewrite_codes(Rest).
rewrite_codes([34|Cs]) :- !, double_quoted_rewrite(Cs).
rewrite_codes([_|Cs]) :- rewrite_codes(Cs).

% Inside double quotes only a `$` that is not escaped expands.
double_quoted_rewrite([34|Cs]) :- !, rewrite_codes(Cs).
double_quoted_rewrite([92, _|Cs]) :- !, double_quoted_rewrite(Cs).
double_quoted_rewrite([36, C|_]) :- expands_after_dollar(C), !.
double_quoted_rewrite([_|Cs]) :- double_quoted_rewrite(Cs).

% A name or a positional parameter, `${`, `$(`, `$[` or a special parameter.
% A `$` before anything else stays a `$`.
expands_after_dollar(C) :- code_type(C, csym), !.
expands_after_dollar(C) :- memberchk(C, `{([*@#?-$!`).

% A word whose text before its first unquoted `*`, `?` or `[` is empty or
% starts with `-`: the shell may turn it into the name of a file that reads as
% an option, which the rules never see (ADR 0195). A file wildcard is written
% after `./`.
option_wildcard(Raw) :-
    % No wildcard at all is the usual case: do not walk the command for it.
    once(( member(Char, [*, ?, '[']), sub_atom(Raw, _, _, _, Char) )),
    atom_codes(Raw, Codes),
    option_wildcard_words(Codes).

option_wildcard_words(Codes) :-
    sw_skip_space(Codes, Word),
    Word \== [],
    wild_word(Word, Before, Wild, After),
    (   Wild == true, ( Before == [] ; Before = [45|_] )
    ->  true
    ;   option_wildcard_words(After)
    ).

% wild_word(+Codes, -Before, -Wild, -After): one word as sw_word/3 reads it,
% with its text up to its first unquoted wildcard and whether it has one.
wild_word([], [], false, []).
wild_word([C|Cs], [], false, [C|Cs]) :- sw_space(C), !.
wild_word([C|Cs], [], true, After) :-
    memberchk(C, `*?[`), !,
    sw_word(Cs, _, After).
wild_word([Q|Cs], Before, Wild, After) :-
    ( Q == 39 ; Q == 34 ), !,
    sw_quoted(Q, Cs, Inside, Rest),
    append(Inside, More, Before),
    wild_word(Rest, More, Wild, After).
wild_word([92, C|Cs], [C|Before], Wild, After) :- !,
    wild_word(Cs, Before, Wild, After).
wild_word([C|Cs], [C|Before], Wild, After) :- wild_word(Cs, Before, Wild, After).

% The words of a command, cut also at `=`, `:`, `@`, `,` and braces, so the
% path in `--file=.env` or `HEAD:.env` is one of them.
command_path(Raw, Path) :-
    shell_words(Raw, Words),
    member(Word, Words),
    split_string(Word, "=:@,{}", "", Parts),
    member(Part, Parts),
    atom_string(Path, Part).

% shell_words(+Cmd, -Words): the words of a command as a shell reads them.
% Words split at unquoted spaces and tabs. 'single' and "double" quotes and
% backslashes are removed, so a quoted word is the text inside it ("/etc/x"
% is /etc/x). An unclosed quote runs to the end.
shell_words(Cmd, Words) :-
    atom_codes(Cmd, Codes),
    sw_words(Codes, Words).

sw_words(Codes, Words) :-
    sw_skip_space(Codes, Rest),
    (   Rest == []
    ->  Words = []
    ;   sw_word(Rest, WordCodes, After),
        atom_codes(Word, WordCodes),
        Words = [Word|More],
        sw_words(After, More)
    ).

sw_skip_space([C|Cs], Rest) :- sw_space(C), !, sw_skip_space(Cs, Rest).
sw_skip_space(Cs, Cs).

sw_space(32).
sw_space(9).

% sw_word(+Codes, -WordCodes, -After): one word, up to an unquoted space.
sw_word([], [], []).
sw_word([C|Cs], [], [C|Cs]) :- sw_space(C), !.
sw_word([Q|Cs], Word, After) :-
    ( Q == 39 ; Q == 34 ), !,
    sw_quoted(Q, Cs, Inside, Rest),
    append(Inside, More, Word),
    sw_word(Rest, More, After).
sw_word([92, C|Cs], [C|Word], After) :- !, sw_word(Cs, Word, After).
sw_word([C|Cs], [C|Word], After) :- sw_word(Cs, Word, After).

% sw_quoted(+Quote, +Codes, -Inside, -Rest): up to the closing quote. In
% double quotes a backslash escapes a quote, a backslash, $ and a backtick.
sw_quoted(_, [], [], []).
sw_quoted(Q, [Q|Cs], [], Cs) :- !.
sw_quoted(34, [92, C|Cs], [C|Inside], Rest) :-
    memberchk(C, [34, 92, 36, 96]), !,
    sw_quoted(34, Cs, Inside, Rest).
sw_quoted(Q, [C|Cs], [C|Inside], Rest) :- sw_quoted(Q, Cs, Inside, Rest).
