% The layer steps of the gate trace (docs/design/gate-view/SPEC.md). The
% interpreter in trace.pl calls tr_hook/5 when a clause of one of these
% predicates exits, and each hook logs a structured step row for
% src/adapters/swipl/trace.ts: the answer of decide_rule/4, the candidates and
% the outcome of each level (apply_level/5), taint/6 and the grant at the end
% of decide_steps/5. A hook only reads; one that fails or throws is ignored.
% The names tie this file to rules/core/gate.pl: the golden test over every
% case (test/gate-trace-golden.test.ts) fails when they drift.
%
% tr_hook(+Name/Arity, +GoalNode, +ClauseNode, +ci(File, Line, Index), +Goal)

tr_hook(decide_rule/4, Id, _, _, decide_rule(_, _, D, R)) :-
    core_strength(R, D, S),
    assertz(tr_step([decide_rule, Id, D, R, S])).

tr_hook(candidate/5, Id, _, ci(_, _, Idx), candidate(_, _, _, _, c(D, S, N, K))) :-
    nth1(Idx, [restrict, uses, uses, rule], Via),
    (   tr_lastsrc(ci(F, L, I)) -> true ; F = '', L = 0, I = 0 ),
    assertz(tr_step([cand, Id, D, S, N, K, Via, F, L, I])).

tr_hook(level_candidates/5, Id, _, _, level_candidates(_, _, _, _, Cs)) :-
    retractall(tr_cands(_)), assertz(tr_cands(Cs)),
    assertz(tr_step([cands, Id])).

% A level the lock skipped is the first clause; otherwise the entered
% candidates and the one chosen are what apply_level/5 computed from Cs.
tr_hook(apply_level/5, Id, _, ci(_, _, Idx),
        apply_level(_, _, M-_, s(D0, R0, F0, L0), s(D1, R1, F1, L1))) :-
    (   Idx > 1, tr_cands(Cs)
    ->  Applied = true,
        findall(C, ( member(C, Cs), enters(C, D0, F0) ), Es),
        maplist(tr_row, Cs, CR), maplist(tr_row, Es, ER),
        (   Es = [E|Rest]
        ->  foldl(better, Rest, E, Best), tr_row(Best, BR), Chosen = [BR]
        ;   Chosen = [] )
    ;   Applied = false, CR = [], ER = [], Chosen = [] ),
    retractall(tr_cands(_)),
    assertz(tr_step([level, Id, M, D0, R0, D1, R1, F0, F1, L0, L1, Applied, CR, ER, Chosen])).

tr_hook(taint/6, Id, _, _, taint(_, _, D0, R0, D1, R1)) :-
    assertz(tr_step([taint, Id, D0, R0, D1, R1])).

tr_hook(decide_steps/5, Id, _, _, decide_steps(_, _, steps(_, _, D2-R2), D, R)) :-
    (   D2 == ask, granted -> A = true ; A = false ),
    assertz(tr_step([grant, Id, D2, R2, D, R, A])).

% The source of a candidate: the clause of restrict/3, uses/1,2, rule/4 or
% lib_restrict/5 that exited last.
tr_hook(PI, _, _, Ci, _) :-
    memberchk(PI, [restrict/3, uses/1, uses/2, rule/4, lib_restrict/5]),
    retractall(tr_lastsrc(_)), assertz(tr_lastsrc(Ci)).

tr_row(c(D, S, N, K), [D, S, N, K]).
