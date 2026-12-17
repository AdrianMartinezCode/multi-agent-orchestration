% Shell helpers.

% Shell syntax that chains, pipes, substitutes or redirects.
compound_shell(Raw) :-
    sub_atom(Raw, _, 1, _, C),
    memberchk(C, [';', '&', '|', '`', '<', '>', '\n']), !.
compound_shell(Raw) :-
    sub_atom(Raw, _, _, _, '$(').
