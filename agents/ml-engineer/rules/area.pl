% The ML engineer writes only feature and model code, ml/model/, and its notes under runs/.
% Hands no task on (ADR 0087). Commits run the repo's hooks.
uses(edit_only(own_area, ['/ml/model', '/runs'])).
uses(no_delegation).
uses(no_verify_skip).
