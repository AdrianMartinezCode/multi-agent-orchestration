% Pages an agent's browser may open (ADR 0005, ADR 0101, ADR 0147).
:- multifile lib_restrict/5.

% uses(local_pages(Name)): the browser opens pages on this machine only.
lib_restrict(local_pages(Name), _, tool(_, capability(browser, _, URL)), deny, Name) :-
    URL \== none,
    \+ local_page(URL).

% uses(local_pages_and_mockups(Name)): the same, and the agent's own mockups.
lib_restrict(local_pages_and_mockups(Name), _, tool(_, capability(browser, _, URL)), deny, Name) :-
    URL \== none,
    \+ local_page(URL),
    \+ mockup_page(URL).

% A page on this machine: a sandbox or a dev server. The host ends the
% authority: nothing, a path, or a port and then nothing or a path. So
% http://localhost:3000@evil.com/ (user info) is not local.
local_page(URL) :-
    member(Host, ['http://localhost', 'http://127.0.0.1']),
    atom_concat(Host, Rest, URL),
    local_rest(Rest), !.

local_rest('').
local_rest(Rest) :- sub_atom(Rest, 0, 1, _, '/').
local_rest(Rest) :-
    atom_concat(':', After, Rest),
    atom_codes(After, Codes),
    append(Digits, Tail, Codes),
    Digits \== [],
    forall(member(C, Digits), between(48, 57, C)),
    (   Tail == []
    ;   Tail = [47|_]
    ), !.

% A mockup: a file:// URL of an .html file under the agent's own runs/ folder,
% written so the browser cannot read another file from it: no query or fragment
% (the file would end before .html), no parent step in any spelling (.. or a
% percent escape), and nothing the browser drops or turns into a / (a control
% character or a backslash) (ADR 0195).
mockup_page(URL) :-
    acting_workdir(Dir),
    atomic_list_concat(['file://', Dir, '/runs/'], Runs),
    sub_atom(URL, 0, _, _, Runs),
    sub_atom(URL, _, 5, 0, '.html'),
    \+ sub_atom(URL, _, _, _, '..'),
    atom_codes(URL, Codes),
    \+ ( member(C, Codes), ( C < 32 ; memberchk(C, `%?#\\`) ) ).
