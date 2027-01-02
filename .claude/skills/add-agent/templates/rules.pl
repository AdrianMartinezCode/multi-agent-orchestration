% agentbus/agents/<id>/rules/<name>.pl: this agent's own rules (ADR 0083, 0147, 0148).
% Optional. Loaded into module 'agent:<id>', reloaded on change; a file that
% does not load fails the agent closed (rules_error). They resolve over the
% core's answer and the agent's team rules by strength (default, firm,
% invariant); see docs/guides/rules-and-approvals.md. The decision shows as
% '<id>:<Name>'. Actions are the terms in agentbus/rules/core/gate.pl:
% send(To), tool(Tool, bash(Raw, Cmd)), tool(Tool, edit(Path, Dir)),
% tool(Tool, read(Path, Dir)) for Read, Grep, Glob and LS (ADR 0087),
% create_task(To, Workspace), custom_tool(Name, InputJson), turn, ...
% Shared facts such as tainted, thread_hops/1 and own_tool/2 are visible.

% 1. First choice: declare a library rule from agentbus/rules/lib (the table in the
%    guide). It only tightens; the optional strength (default | firm |
%    invariant, invariant only for deny) says whether levels below may loosen it.
uses(no_delegation).
uses(edit_only(runs_only, ['/runs'])).

% 2. What no library rule covers: restrict(Action, Decision, Name). It can
%    only make the decision stricter: allow -> ask or deny, ask -> deny.
restrict(tool(_, bash(_, Cmd)), deny, no_push) :-
    sub_atom(Cmd, 0, _, _, 'git push').

% 3. Only to loosen (rare, review each one): rule(Action, Decision, Strength,
%    Name). It cannot loosen a firm or invariant rule above it, and the
%    decision shows as '<id>:<Name>[loosens:<rule>]'.
% rule(tool(_, bash(_, ls)), allow, default, allow_ls).
