% Safety limits (ADR 0035), read by hop_limit/1 and turn_limit/1 in
% gate.pl. Edit and the next decision uses the new value.

% A message chain may be at most this many hops from the human's message.
max_hops(10).

% A thread may have at most this many committed turns.
max_thread_turns(30).
