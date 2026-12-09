% The evaluator's browser opens pages on this machine only (ADR 0005,
% ADR 0101): a sandbox or a dev server the task names.
restrict(tool(_, capability(browser, _, URL)), deny, local_pages_only) :-
    URL \== none,
    \+ local_page(URL).

local_page(URL) :- sub_atom(URL, 0, _, _, 'http://localhost:').
local_page(URL) :- sub_atom(URL, 0, _, _, 'http://localhost/').
local_page(URL) :- sub_atom(URL, 0, _, _, 'http://127.0.0.1:').
local_page(URL) :- sub_atom(URL, 0, _, _, 'http://127.0.0.1/').
