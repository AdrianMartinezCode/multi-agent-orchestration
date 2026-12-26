% Path helpers, visible to the features and to every agent's rules.

% The paths a tool's Path stands for: as written and, when a symlink leads
% elsewhere, where it goes on disk (ADR 0195).
opened_path(Path, Path).
opened_path(_, Real) :- real_path(Real).

% Each of them with the folder to judge it against: Dir, or for the one on
% disk, Dir with its own symlinks followed.
opened_in(Path, Dir, Path, Dir).
opened_in(_, Dir, Real, RealDir) :-
    real_path(Real),
    ( real_dir(R) -> RealDir = R ; RealDir = Dir ).

% Every one of them is Dir or below it.
all_inside(Dir, Path) :-
    forall(opened_in(Path, Dir, P, D), inside(D, P)).

% Path is Dir or below it. Both are absolute and resolved; none is missing.
inside(Dir, Path) :-
    Dir \== none, Path \== none,
    (   Path == Dir
    ->  true
    ;   ( sub_atom(Dir, _, 1, 0, '/') -> Prefix = Dir
        ; atom_concat(Dir, '/', Prefix) ),
        sub_atom(Path, 0, _, _, Prefix)
    ).
