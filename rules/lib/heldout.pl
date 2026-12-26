% The held-out test set lives in a folder named ml-heldout (ADR 0087). Only
% the model-evaluator reads it, with the human's approval (ADR 0147).
:- multifile lib_restrict/5.

names_heldout(Text) :-
    sub_atom(Text, _, _, _, 'ml-heldout').

% uses(no_heldout): the agent may not read the folder or name it in a command.
lib_restrict(no_heldout, _, tool(_, read(Path, _)), deny, no_heldout) :-
    once(( opened_path(Path, Read), names_heldout(Read) )).
lib_restrict(no_heldout, _, tool(_, bash(_, Cmd)), deny, no_heldout) :-
    names_heldout(Cmd).

% uses(search_scope): a search over a folder that holds it (a home directory,
% /) would read it too: Grep and Glob stay inside the worktree or the ML store.
lib_restrict(search_scope, _, tool(Tool, read(Path, Dir)), deny, search_scope) :-
    memberchk(Tool, ['Grep', 'Glob']),
    once(( opened_in(Path, Dir, P, D),
           \+ inside(D, P),
           \+ sub_atom(P, _, _, _, '/ml-store') )).

% uses(heldout_ask): every read, search or command that names it asks first,
% and a grant covers that one exact call.
lib_restrict(heldout_ask, _, tool(_, read(Path, _)), ask, heldout_needs_approval) :-
    once(( opened_path(Path, Read), names_heldout(Read) )).
lib_restrict(heldout_ask, _, tool(_, bash(_, Cmd)), ask, heldout_needs_approval) :-
    names_heldout(Cmd).
