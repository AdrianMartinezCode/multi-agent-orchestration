% The model evaluator writes only the evaluation harness, ml/eval/, and its reports under runs/.
% Hands no task on (ADR 0087). Commits run the repo's hooks by the team's rule.
uses(edit_only(own_area, ['/ml/eval', '/runs'])).
uses(no_delegation).
