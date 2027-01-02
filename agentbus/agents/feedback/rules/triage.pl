% The feedback agent reads and proposes; it never edits code, and hands a
% change to the system only to the agents that build it (ADR 0126).
uses(no_edit(no_code)).
uses(delegate_only(builders_only, [debugger, lead])).
