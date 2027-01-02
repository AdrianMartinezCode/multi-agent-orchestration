% The gate's proof tracer (docs/design/gate-view/SPEC.md): trace_decide/8
% interprets decide/4 with a meta-interpreter and logs every call, exit, redo,
% fail and exception as facts, so a failed branch survives backtracking. It
% returns the log as rows (a list of lists of atoms and numbers, the only shape
% engine.once() hands back) and src/adapters/out/swipl/trace.ts builds the tree.
% It changes no decision: the gate runs decide_steps/5 first and compares.
%
% Rows:  [n, Id, Parent, Kind, Goal, Pred, Module, File, Line, Index, Bindings, Extra]
%        [p, Id, Port, Text, Seq]   [h, Id, File, Line, Index, Seq] (a clause whose head did not unify)
% Seq numbers the ports and head failures in the order the run logged them.
% An unbound variable prints as _G1, _G2, ...: one name per variable, kept
% for the whole run (as an attribute, so a variable named once keeps its name).
% Kind is goal (a predicate call, its children the clauses tried), clause,
% fact (an asserted fact, no file), builtin or cut; \+, findall, forall, foldl,
% catch, once and ignore are goal nodes whose children are the goals inside.
% Cut is exact (prolog_cut_to/1 to the choice point before the clauses).
% After Cap nodes nothing more is logged and the rest runs plain.
% trace_steps.pl holds the hooks that log the layer steps.

:- dynamic tr_node/11, tr_port/4, tr_headfail/5, tr_step/1, tr_cap/1, tr_trunc/1.
:- dynamic tr_cands/1, tr_lastsrc/1, tr_src/3, tr_src_done/1.

trace_decide(Agent, Action, Cap, D, R, Rows, Steps, Trunc) :-
    setup_call_cleanup(
        tr_reset(Cap),
        tr_run(Agent, Action, D, R, Rows, Steps, Trunc),
        tr_clear).

tr_reset(Cap) :-
    tr_clear, flag(tr_id, _, 0), flag(tr_seq, _, 0), flag(tr_var, _, 0),
    assertz(tr_cap(Cap)).

tr_clear :-
    retractall(tr_node(_, _, _, _, _, _, _, _, _, _, _)),
    retractall(tr_port(_, _, _, _)), retractall(tr_headfail(_, _, _, _, _)),
    retractall(tr_step(_)), retractall(tr_cap(_)), retractall(tr_trunc(_)),
    retractall(tr_cands(_)), retractall(tr_lastsrc(_)).

% An exception in the rules is the answer deny, rules_error/0, as in the gate.
tr_run(Agent, Action, D, R, Rows, Steps, Trunc) :-
    catch(( once(tr_goal(user, decide(Agent, Action, D1, R1), -1, [], _)),
            Out = ok(D1, R1) ),
          E, ( tr_text(E, T), assertz(tr_step([error, T])), Out = error )),
    (   Out = ok(D, R) -> true ; D = deny, R = 'rules_error/0' ),
    findall([n, Id, P, K, G, Pr, M, F, L, I, B, X],
            tr_node(Id, P, K, G, Pr, M, F, L, I, B, X), Ns),
    findall([p, Id, Po, T1, S1], tr_port(Id, Po, T1, S1), Ps),
    findall([h, Id, F1, L1, I1, S2], tr_headfail(Id, F1, L1, I1, S2), Hs),
    append([Ns, Ps, Hs], Rows),
    findall(S, tr_step(S), Steps),
    (   tr_trunc(T0) -> Trunc = T0 ; Trunc = 0 ).

% A node, Id 0 when the cap is reached or the parent was not logged.
tr_new(0, _, _, _, _, _, _, _, 0) :- !.
tr_new(Pa, Kind, G, N/A, Mod, ci(F, L, I), Bs, X, Id) :-
    flag(tr_id, N0, N0 + 1), Id0 is N0 + 1,
    tr_cap(Cap),
    (   Id0 =< Cap
    ->  Id = Id0, tr_text(G, GT), format(atom(Pr), '~w/~w', [N, A]),
        assertz(tr_node(Id, Pa, Kind, GT, Pr, Mod, F, L, I, Bs, X)),
        tr_log(Id, call, '')
    ;   Id = 0, ( tr_trunc(_) -> true ; assertz(tr_trunc(Id0)) )
    ).

% One port, numbered in the order the run reaches it.
tr_log(Id, Port, Text) :-
    flag(tr_seq, S, S + 1), assertz(tr_port(Id, Port, Text, S)).

% A term as text, its unbound variables by name (one name per variable).
tr_text(T, Text) :-
    term_variables(T, Vs), maplist(tr_varname, Vs, Ns),
    copy_term_nat(T-Vs, T1-Vs1), maplist(tr_named, Vs1, Ns),
    format(atom(Text), '~W', [T1, [quoted(true), numbervars(true)]]).

tr_named('$VAR'(N), N).

tr_varname(V, N) :-
    (   get_attr(V, tr_var, N0) -> N = N0
    ;   flag(tr_var, K0, K0 + 1), K is K0 + 1,
        format(atom(N), '_G~w', [K]), put_attr(V, tr_var, N)
    ).

% A named variable unifies like any other.
tr_var:attr_unify_hook(_, _).

% The four ports around Goal; Exit is the goal to print at exit, or none.
tr_traced(0, Goal, _) :- !, call(Goal).
tr_traced(Id, Goal, Exit) :-
    (   catch(Goal, E, ( tr_text(E, T), tr_log(Id, exception, T), throw(E) )),
        ( Exit == none -> T1 = '' ; tr_text(Exit, T1) ),
        tr_log(Id, exit, T1)
    ;   tr_log(Id, fail, ''), fail
    ),
    (   true
    ;   tr_log(Id, redo, ''), fail
    ).

% tr_body(+Module, +Goal, +Cut, +Parent, +LeftIn, -Left): Cut is cut(Choice,
% clause | local); Left lists what the goals to the left may still try.
tr_body(_, G, _, _, _, _) :- var(G), !, throw(error(instantiation_error, _)).
tr_body(_, true, _, _, L, L) :- !.
tr_body(M, (A, B), Ch, Pa, L0, L) :- !,
    tr_body(M, A, Ch, Pa, L0, L1), tr_body(M, B, Ch, Pa, L1, L).
tr_body(M, (C -> T ; E), Ch, Pa, L0, L) :- !,
    (   tr_cond(M, C, Pa, L0, L1) -> tr_body(M, T, Ch, Pa, L1, L)
    ;   tr_body(M, E, Ch, Pa, L0, L) ).
tr_body(M, (C *-> T ; E), Ch, Pa, L0, L) :- !,
    (   tr_cond(M, C, Pa, L0, L1) *-> tr_body(M, T, Ch, Pa, L1, L)
    ;   tr_body(M, E, Ch, Pa, L0, L) ).
tr_body(M, (C -> T), Ch, Pa, L0, L) :- !,
    (   tr_cond(M, C, Pa, L0, L1) -> tr_body(M, T, Ch, Pa, L1, L) ).
tr_body(M, (A ; B), Ch, Pa, L0, L) :- !,
    (   tr_body(M, A, Ch, Pa, L0, L) ; tr_body(M, B, Ch, Pa, L0, L) ).
tr_body(_, !, cut(Ch, Scope), Pa, L, L) :- !,
    tr_cut(Pa, L), prolog_cut_to(Ch),
    (   true ; Scope == clause, tr_failed(Pa), fail ).
tr_body(_, M:G, Ch, Pa, L0, L) :- !, tr_body(M, G, Ch, Pa, L0, L).
tr_body(M, call(G), _, Pa, L0, L) :- !, tr_cond(M, G, Pa, L0, L).
tr_body(M, G, _, Pa, L0, L) :-
    G =.. [call, F|Args], Args \== [], !,
    tr_addargs(F, Args, G1), tr_cond(M, G1, Pa, L0, L).
tr_body(M, G, _, Pa, L0, L) :- tr_goal(M, G, Pa, L0, L).

tr_addargs(M:F, Args, M:G) :- !, tr_addargs(F, Args, G).
tr_addargs(F, Args, G) :- F =.. L0, append(L0, Args, L1), G =.. L1.

tr_cond(M, C, Pa, L0, L) :-
    prolog_current_choice(Ch), tr_body(M, C, cut(Ch, local), Pa, L0, L).
tr_local(M, G, Pa) :- tr_cond(M, G, Pa, [], _).

tr_failed(0) :- !.
tr_failed(Id) :- tr_log(Id, fail, '').

% The control and meta goals; their inner goals become children.
tr_goal(M, \+ G, Pa, L, L) :- !, tr_wrap(M, \+ G, Pa, tr_neg(M, G)).
tr_goal(M, findall(T, G, Ts), Pa, L, L) :- !,
    tr_wrap(M, findall(T, G, Ts), Pa, tr_findall(M, T, G, Ts)).
tr_goal(M, forall(C, A), Pa, L, L) :- !,
    tr_wrap(M, forall(C, A), Pa, tr_forall(M, C, A)).
tr_goal(M, catch(G, E, R), Pa, L, L) :- !,
    tr_wrap(M, catch(G, E, R), Pa, tr_catch(M, G, E, R)).
tr_goal(M, once(G), Pa, L, L) :- !, tr_wrap(M, once(G), Pa, tr_once(M, G)).
tr_goal(M, ignore(G), Pa, L, L) :- !, tr_wrap(M, ignore(G), Pa, tr_ignore(M, G)).
tr_goal(M, G, Pa, L, L) :-
    G =.. [foldl, F|Rest], length(Rest, N), N >= 3, N =< 5, !,
    append(Lists, [V0, V], Rest),
    tr_wrap(M, G, Pa, tr_foldl(M, F, Lists, V0, V)).
tr_goal(_, member(X, Ys), Pa, L0, [pmem(Rest)|L0]) :- !,
    tr_new(Pa, builtin, member(X, Ys), member/2, lists, ci('', 0, 0), [], [], Id),
    (   Id == 0 -> member(X, Ys), Rest = []
    ;   tr_traced(Id, tr_member(X, Ys, Rest), member(X, Ys)) ).
tr_goal(M, G, Pa, L0, L) :-
    (   tr_own(M, G, Mod) -> tr_user(Mod, G, Pa, L0, L)
    ;   tr_leaf(M, G, Pa), L = L0 ).

tr_wrap(M, G, Pa, Inner) :-
    functor(G, N, A),
    tr_new(Pa, goal, G, N/A, M, ci('', 0, 0), [], [], Id),
    (   Id == 0 -> call(M:G) ; tr_traced(Id, call(Inner, Id), G) ).

tr_neg(M, G, Id) :- \+ tr_local(M, G, Id).
tr_findall(M, T, G, Ts, Id) :- findall(T, tr_local(M, G, Id), Ts).
tr_forall(M, C, A, Id) :- \+ ( tr_local(M, C, Id), \+ tr_local(M, A, Id) ).
tr_catch(M, G, E, R, Id) :- catch(tr_local(M, G, Id), E, tr_local(M, R, Id)).
tr_once(M, G, Id) :- tr_local(M, G, Id), !.
tr_ignore(M, G, Id) :- ( tr_local(M, G, Id) -> true ; true ).

tr_foldl(_, _, [[]|_], V, V, _) :- !.
tr_foldl(M, F, Lists, V0, V, Id) :-
    tr_heads(Lists, Xs, Rest), append(Xs, [V0, V1], Extra),
    G =.. [call, F|Extra],
    tr_local(M, G, Id), tr_foldl(M, F, Rest, V1, V, Id).

tr_heads([], [], []).
tr_heads([[X|T]|Ls], [X|Xs], [T|Ts]) :- tr_heads(Ls, Xs, Ts).

tr_member(X, [H|T], Rest) :- ( X = H, Rest = T ; tr_member(X, T, Rest) ).

% A goal defined in user or in an agent or team module is interpreted; the
% rest (built-ins, library predicates, undefined ones) is a leaf.
tr_own(M, G, Mod) :-
    callable(G),
    predicate_property(M:G, defined),
    \+ predicate_property(M:G, built_in),
    \+ predicate_property(M:G, foreign),
    predicate_property(M:G, implementation_module(Mod)),
    (   Mod == user ; sub_atom(Mod, 0, _, _, 'agent:') ; sub_atom(Mod, 0, _, _, 'team:') ), !.

tr_leaf(M, G, Pa) :-
    (   callable(G), functor(G, N, A) -> true ; N = G, A = 0 ),
    (   callable(G), predicate_property(M:G, implementation_module(IM)) -> true ; IM = M ),
    tr_new(Pa, builtin, G, N/A, IM, ci('', 0, 0), [], [], Id),
    (   Id == 0 -> call(M:G) ; tr_traced(Id, call(M:G), G) ).

tr_user(Mod, G, Pa, L0, L) :-
    functor(G, N, A),
    tr_new(Pa, goal, G, N/A, Mod, ci('', 0, 0), [], [], Id),
    (   Id == 0
    ->  call(Mod:G), L = L0
    ;   copy_term(G, Gc),
        tr_traced(Id, tr_clauses(Mod, G, Gc, Id, Pend), G),
        L = [Pend|L0]
    ).

% One clause of the goal: a clause node, its body interpreted. The choice
% point Ch comes before the clauses, so a cut in the body removes them.
tr_clauses(Mod, G, Gc, Id, pend(Mod, Gc, Ref)) :-
    prolog_current_choice(Ch),
    tr_candidate(Mod, G, Id, Ref, Idx, Body),
    tr_where(Ref, File, Line),
    functor(G, N, A),
    (   File == '', Body == true -> Kind = fact, Bs = []
    ;   Kind = clause, tr_bindings(File, Line, G, Bs) ),
    tr_new(Id, Kind, G, N/A, Mod, ci(File, Line, Idx), Bs, [], Cid),
    tr_traced(Cid, tr_body(Mod, Body, cut(Ch, clause), Cid, [pend(Mod, Gc, Ref)], _), none),
    (   Cid == 0 -> true
    ;   catch(ignore(tr_hook(N/A, Id, Cid, ci(File, Line, Idx), G)), _, true) ).

% The clauses in order. A static predicate is walked whole, to log the heads
% that did not unify; a dynamic one (facts) only the clauses that match.
tr_candidate(Mod, G, Id, Ref, Idx, Body) :-
    functor(G, N, A), functor(H, N, A),
    (   predicate_property(Mod:G, dynamic)
    ->  clause(Mod:G, Body, Ref),
        (   clause_property(Ref, file(_)) -> nth_clause(Mod:H, Idx, Ref) ; Idx = 0 )
    ;   nth_clause(Mod:H, Idx, Ref), clause(Mod:H, Body, Ref),
        (   H = G -> true
        ;   tr_where(Ref, F, L), flag(tr_seq, S, S + 1),
            assertz(tr_headfail(Id, F, L, Idx, S)), fail )
    ).

tr_where(Ref, File, Line) :-
    (   clause_property(Ref, file(F)), clause_property(Ref, line_count(L))
    ->  File = F, Line = L
    ;   File = '', Line = 0 ).

% A cut node: how many alternatives it pruned, and where most.
tr_cut(0, _) :- !.
tr_cut(Pa, Left) :-
    findall(P-N, ( member(E, Left), tr_pruned(E, P, N), N > 0 ), Ps),
    tr_sum(Ps, 0, Total),
    (   Ps = [P0-N0|Rest] -> foldl(tr_most, Rest, P0-N0, Best-_) ; Best = '' ),
    tr_new(Pa, cut, !, !/0, user, ci('', 0, 0), [], [Total, Best], _).

tr_sum([], T, T).
tr_sum([_-N|Ps], T0, T) :- T1 is T0 + N, tr_sum(Ps, T1, T).

tr_most(P-N, P0-N0, Best) :- ( N > N0 -> Best = P-N ; Best = P0-N0 ).

tr_pruned(pmem(Rest), 'member/2', N) :- is_list(Rest), length(Rest, N).
tr_pruned(pend(Mod, Gc, Ref), P, N) :-
    functor(Gc, Nm, Ar), format(atom(P), '~w/~w', [Nm, Ar]),
    functor(H, Nm, Ar),
    findall(R-H, clause(Mod:H, _, R), All),
    tr_after(All, Ref, After),
    findall(x, ( member(_-Hc, After), \+ \+ Hc = Gc ), Xs), length(Xs, N).

tr_after([R-_|T], Ref, After) :- ( R == Ref -> After = T ; tr_after(T, Ref, After) ).
tr_after([], _, []).

% Head bindings with the names in the source, from the clause's file and line
% (read once per file); positional A1.. when the source has none.
tr_bindings(File, Line, G, Bs) :-
    (   tr_source(File, Line, T)
    ->  tr_collect(T, G, [], Rev), reverse(Rev, Pairs),
        maplist(tr_binding, Pairs, Bs)
    ;   G =.. [_|Args], tr_pos(Args, 1, Bs) ).

% Not in a findall: the names it gives variables must outlive it.
tr_binding(N-X, [N, V]) :- tr_text(X, V).

tr_pos([], _, []).
tr_pos([A|As], I, [[N, V]|Bs]) :-
    format(atom(N), 'A~w', [I]), tr_text(A, V), I1 is I + 1, tr_pos(As, I1, Bs).

tr_collect(T, L, Acc0, Acc) :-
    (   nonvar(T), T = '$VAR'(N)
    ->  ( memberchk(N-_, Acc0) -> Acc = Acc0 ; Acc = [N-L|Acc0] )
    ;   compound(T), compound(L), functor(T, F, A), functor(L, F, A)
    ->  T =.. [_|Ts], L =.. [_|Ls], foldl(tr_collect_pair, Ts, Ls, Acc0, Acc)
    ;   Acc = Acc0 ).

tr_collect_pair(T, L, Acc0, Acc) :- tr_collect(T, L, Acc0, Acc).

tr_source(File, Line, T) :-
    (   tr_src_done(File) -> true ; tr_index_file(File) ),
    tr_src(File, Line, T).

tr_index_file(File) :-
    assertz(tr_src_done(File)),
    catch(setup_call_cleanup(open(File, read, S), tr_read_all(S, File), close(S)), _, true).

tr_read_all(S, File) :-
    repeat,
    catch(read_term(S, T, [term_position(P), variable_names(Vs)]), _, T = end_of_file),
    (   T == end_of_file -> !
    ;   tr_head(T, H),
        maplist(tr_name_var, Vs),
        stream_position_data(line_count, P, Line),
        assertz(tr_src(File, Line, H)),
        fail
    ).

tr_name_var(N = '$VAR'(N)).

tr_head((H :- _), H1) :- !, tr_unqualify(H, H1).
tr_head((:- _), _) :- !, fail.
tr_head((_ --> _), _) :- !, fail.
tr_head(H, H1) :- tr_unqualify(H, H1).

tr_unqualify(_:H, H) :- !.
tr_unqualify(H, H).
