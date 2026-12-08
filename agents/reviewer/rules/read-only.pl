% The reviewer never changes the code it reviews, and hands no work on;
% its subagents' calls reach the gate as the reviewer's (ADR 0086).
restrict(tool(_, edit(_, _)), deny, read_only).
restrict(create_task(_, _), deny, no_delegation).
