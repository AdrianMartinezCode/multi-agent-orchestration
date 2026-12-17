% Pages an agent's browser may open (ADR 0005, ADR 0101).

% A page on this machine: a sandbox or a dev server.
local_page(URL) :- sub_atom(URL, 0, _, _, 'http://localhost:').
local_page(URL) :- sub_atom(URL, 0, _, _, 'http://localhost/').
local_page(URL) :- sub_atom(URL, 0, _, _, 'http://127.0.0.1:').
local_page(URL) :- sub_atom(URL, 0, _, _, 'http://127.0.0.1/').

% A mockup: a file:// URL of an .html file under a runs/ folder.
mockup_page(URL) :-
    sub_atom(URL, 0, _, _, 'file:///'),
    sub_atom(URL, _, _, _, '/runs/'),
    sub_atom(URL, _, 5, 0, '.html'),
    \+ sub_atom(URL, _, _, _, '..').
