% agents/<id>/rules/<name>.pl: this agent's own rules (ADR 0083). Optional.
% Loaded into module 'agent:<id>', reloaded on change. Each clause can only
% make the gate's decision stricter: allow -> ask or deny, ask -> deny. The
% decision shows as '<id>:<Name>'. Actions are the terms in rules/gate.pl:
% send(To), tool(Tool, bash(Raw, Cmd)), tool(Tool, edit(Path, Dir)),
% tool(Tool, read(Path, Dir)) for Read, Grep, Glob and LS (ADR 0087),
% create_task(To, Workspace), custom_tool(Name, InputJson), turn, ...
% Shared facts such as tainted, thread_hops/1 and own_tool/2 are visible.

% restrict(Action, Decision, Name).
restrict(tool(_, bash(_, Cmd)), deny, no_push) :-
    sub_atom(Cmd, 0, _, _, 'git push').
restrict(create_task(_, _), ask, ask_before_delegating).
