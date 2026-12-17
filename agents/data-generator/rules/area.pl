% The data generator writes only the data pipeline, ml/data/, and its notes under runs/.
% Hands no task on (ADR 0087). Commits run the repo's hooks.
uses(edit_only(own_area, ['/ml/data', '/runs'])).
uses(no_delegation).
uses(no_verify_skip).
