% The data curator writes only the label guide, split manifest and checks, ml/curation/, and its notes under runs/.
% Hands no task on (ADR 0087). Commits run the repo's hooks by the team's rule.
uses(edit_only(own_area, ['/ml/curation', '/runs'])).
uses(no_delegation).
