% Held-out eval cases live in a folder named evals-holdout, beside regression/
% and capability/ (ADR 0162 §4). The eval runner reads them in code; no agent
% does. rules/features/tools.pl denies every agent a read, search or command
% that names the folder (eval_holdout/1), the way ml-heldout is kept (ADR 0087).

names_eval_holdout(Text) :-
    atom(Text),
    sub_atom(Text, _, _, _, 'evals-holdout').
