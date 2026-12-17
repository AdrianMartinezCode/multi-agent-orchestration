% Safety limits (ADR 0035), read by hop_limit/1 and turn_limit/1 in
% gate.pl. Edit and the next decision uses the new value.

% A message chain may be at most this many hops from the human's message.
max_hops(10).

% A thread may have at most this many committed turns.
max_thread_turns(30).

% Delegation guards (ADR 0067), read by task_depth/1 and open_tasks/1.
% A task may sit at most this many tasks below the one its caller started from.
max_task_depth(3).

% A caller may have at most this many tasks that are not final (ADR 0092).
max_open_tasks(4).
