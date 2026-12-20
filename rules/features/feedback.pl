% Feedback on task results (ADR 0126): only an agent with handles_feedback reads
% and resolves it. A note it proposes for another agent's memory always asks:
% feedback is outside text, and memory steers every later turn of that agent.
% The note is in the action, so a grant covers that note only.
:- discontiguous feature_rule/5.

feature_rule(feedback, Agent, feedback(_), D, 'handles_feedback/1') :- !,
    ( handles_feedback(Agent) -> D = allow ; D = deny ).
% An agent rates a finished subtask of its own task with give_feedback; the tool
% checks the task is one. Everyone may, except a judge, which is never asked to.
feature_rule(feedback, Agent, rate_task(_), D, 'rate_task/1') :- !,
    ( judges_evals(Agent) -> D = deny ; D = allow ).
feature_rule(feedback, Agent, amend_memory(Target, _, _, _), D, 'amend_memory/4') :- !,
    (   handles_feedback(Agent), agent(Target), Target \== Agent
    ->  D = ask
    ;   D = deny
    ).
