% Library rules an agent declares with uses(Rule) in agents/<id>/rules/*.pl
% instead of writing the clauses itself (ADR 0147).
%
% lib_restrict(Rule, Agent, Action, Decision, Name) answers like restrict/3
% does: for an Action it gives a Decision and the Name the gate shows as
% '<Agent>:<Name>'. The name comes from the declaration, so a library rule
% keeps the name the agent's own clause had. Like restrict/3 it can only
% tighten, whatever its strength (see resolve_levels/6 in
% rules/core/gate.pl); uses(Rule, Strength) says how far a level below may
% go against it. The rules sit in
% this folder by theme: here the edits, in delegation.pl the tasks.
:- multifile lib_restrict/5.

% uses(edit_only(Name, Subs)): the agent edits only inside one of the Subs of
% its workspace, such as ['/runs'].
lib_restrict(edit_only(Name, Subs), _, tool(_, edit(Path, Dir)), deny, Name) :-
    once(( opened_in(Path, Dir, P, D),
           \+ ( D \== none,
                member(Sub, Subs),
                atom_concat(D, Sub, Area),
                inside(Area, P) ) )).

% uses(edit_except(Name, Subs)): the agent edits any file of its workspace
% except under one of the Subs, such as ['/src/ui']. Same path handling as
% edit_only; with no workspace there is no area to exclude.
lib_restrict(edit_except(Name, Subs), _, tool(_, edit(Path, Dir)), deny, Name) :-
    opened_in(Path, Dir, P, D),
    D \== none,
    member(Sub, Subs),
    atom_concat(D, Sub, Area),
    inside(Area, P), !.

% uses(no_edit(Name)): the agent edits no file.
lib_restrict(no_edit(Name), _, tool(_, edit(_, _)), deny, Name).
