% Ops reads and operates tasks; it never edits code, and hands work only to
% the agents that fix them (ADR 0090), and the builder to update a branch (ADR 0095).
uses(no_edit(no_code)).
uses(delegate_only(fixers_only, [debugger, lead, builder])).
