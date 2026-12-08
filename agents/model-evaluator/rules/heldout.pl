% The held-out test set (a folder named ml-heldout, ADR 0087) is read only
% with the human's approval: every read, search or command that names it
% asks first, and a grant covers that one exact call.
restrict(tool(_, read(Path, _)), ask, heldout_needs_approval) :-
    sub_atom(Path, _, _, _, 'ml-heldout').
restrict(tool(_, bash(_, Cmd)), ask, heldout_needs_approval) :-
    sub_atom(Cmd, _, _, _, 'ml-heldout').
