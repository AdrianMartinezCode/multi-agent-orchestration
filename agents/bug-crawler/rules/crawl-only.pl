% The bug crawler writes only its findings under bughunt/ and hands work to
% no one.
uses(edit_only(bughunt_only, ['/bughunt'])).
uses(no_delegation).
