% Questions to and answers from the human (ADR 0055, 0144).
:- discontiguous feature_rule/5.

% Asking the human grants nothing, so every agent may, tainted or not (ADR 0055).
feature_rule(questions, _, ask_human, allow, 'ask_human_any/0') :- !.
% Only the human answers questions; outside sessions propose, the human confirms (ADR 0144).
feature_rule(questions, _, answer_question, deny, 'human_answers_only/1') :- !.
% An action of that kind with no tool behind it reaches the gate as other(Kind).
feature_rule(questions, _, other(answer_question), deny, 'human_answers_only/1') :- !.
feature_rule(questions, _, tool(Name, _), deny, 'human_answers_only/1') :-
    atom(Name),
    ( member(Name, [answer_question, confirm_answer])
    ; sub_atom(Name, _, _, 0, '__answer_question')
    ; sub_atom(Name, _, _, 0, '__confirm_answer')
    ), !.
