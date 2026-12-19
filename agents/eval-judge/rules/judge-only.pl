% The eval judge reads one item and answers (ADR 0162, ADR 0083 restrict-only):
% everything but get_eval_item and the turn that ends its task is denied, so it
% cannot read files, run commands, message, delegate, remember or ask. The
% allowed list is the whole policy: a new kind of action is denied until named here.
restrict(Action, deny, only_get_eval_item) :-
    \+ judge_may(Action).

judge_may(get_eval_item(_)).
judge_may(turn).
judge_may(update_task).
