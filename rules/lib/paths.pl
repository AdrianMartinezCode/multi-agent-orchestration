% Path helpers, visible to the features and to every agent's rules.

% Path is Dir or below it. Both are absolute and resolved; none is missing.
inside(Dir, Path) :-
    Dir \== none, Path \== none,
    (   Path == Dir
    ->  true
    ;   ( sub_atom(Dir, _, 1, 0, '/') -> Prefix = Dir
        ; atom_concat(Dir, '/', Prefix) ),
        sub_atom(Path, 0, _, _, Prefix)
    ).
