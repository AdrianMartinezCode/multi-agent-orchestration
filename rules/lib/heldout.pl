% The held-out test set lives in a folder named ml-heldout (ADR 0087).
names_heldout(Text) :-
    sub_atom(Text, _, _, _, 'ml-heldout').
