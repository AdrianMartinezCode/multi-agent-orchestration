% Workflow graphs and their runs (ADR 0221).
% workflow(Op, [Reach, Content]): the tool on workflow shapes and their runs.
% Reach is worked out in code: read, ephemeral, project (the agent's own), wide
% (global or a plugin) or approval (a run or a step that needs the human). Only
% a wide write and an approval ask; the content is in the action, so a grant
% covers that one call.
feature_rule(workflows, _, workflow(_, [Reach, _]), ask, 'workflow_wide_scope/2') :-
    atom_string(wide, Reach), !.
feature_rule(workflows, _, workflow(_, [Reach, _]), ask, 'workflow_approval/2') :-
    atom_string(approval, Reach), !.
feature_rule(workflows, _, workflow(_, _), allow, 'workflow/2') :- !.
% finish_node(Outcome): offered only to the turn that has a step to end.
feature_rule(workflows, _, finish_node(_), allow, 'finish_node/1') :- !.
