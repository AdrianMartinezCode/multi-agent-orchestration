% The held-out test set lives in a folder named ml-heldout (ADR 0087). Only
% the model-evaluator reads it, with the human's approval; this agent may
% not read it, search it or name it in a command.
restrict(tool(_, read(Path, _)), deny, no_heldout) :-
    names_heldout(Path).
restrict(tool(_, bash(_, Cmd)), deny, no_heldout) :-
    names_heldout(Cmd).
% A search over a folder that holds it (a home directory, /) would read it
% too: Grep and Glob stay inside the worktree or the ML store.
restrict(tool(Tool, read(Path, Dir)), deny, search_scope) :-
    memberchk(Tool, ['Grep', 'Glob']),
    \+ inside(Dir, Path),
    \+ sub_atom(Path, _, _, _, '/ml-store').

names_heldout(Text) :-
    sub_atom(Text, _, _, _, 'ml-heldout').
