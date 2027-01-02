% The eval lead hands steps to the other members of its team only, and never
% edits a file: every change goes through propose_change and the human's
% approval (ADR 0162 §6, ADR 0100).
uses(delegate_team_or(eval_team_only, [])).
uses(no_edit(no_edits)).
