% The designer's browser opens pages on this machine and its own mockups:
% file:// URLs of .html files under a runs/ folder (ADR 0005, ADR 0101).
restrict(tool(_, capability(browser, _, URL)), deny, local_pages_only) :-
    URL \== none,
    \+ local_page(URL).

local_page(URL) :- sub_atom(URL, 0, _, _, 'http://localhost:').
local_page(URL) :- sub_atom(URL, 0, _, _, 'http://localhost/').
local_page(URL) :- sub_atom(URL, 0, _, _, 'http://127.0.0.1:').
local_page(URL) :- sub_atom(URL, 0, _, _, 'http://127.0.0.1/').
local_page(URL) :-
    sub_atom(URL, 0, _, _, 'file:///'),
    sub_atom(URL, _, _, _, '/runs/'),
    sub_atom(URL, _, 5, 0, '.html'),
    \+ sub_atom(URL, _, _, _, '..').
