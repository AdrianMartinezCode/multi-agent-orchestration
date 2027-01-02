% The layer steps of the gate trace (docs/design/gate-view/SPEC.md). The
% interpreter in trace.pl calls tr_hook/5 when a clause of one of these
% predicates exits, and each hook logs a structured step row for
% src/adapters/out/swipl/trace.ts: the answer of decide_rule/4, the candidates and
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

% Reading what a caller typed (the explain, re-evaluation and matrix
% endpoints): parse_action/5 turns the text of an action term into the term,
% and only a ground term of one of the documented action shapes (the comment
% above action_term/2 in gate.pl) gets through, so decide/4 is never given
% anything else. Status is ok, invalid (not an action) or syntax (Pos is the
% character offset of the error, Msg its text).
parse_action(Text, Action, Status, Pos, Msg) :-
    catch(( term_string(T, Text, [syntax_errors(error)]), R = ok(T) ),
          error(syntax_error(M), Ctx), R = bad(M, Ctx)),
    (   R = ok(T1)
    ->  Pos = 0, Msg = '',
        (   valid_action(T1) -> Action = T1, Status = ok ; Status = invalid )
    ;   R = bad(M1, Ctx1), Status = syntax, Msg = M1,
        ( Ctx1 = string(_, P) -> Pos = P ; Pos = 0 )
    ).

valid_action(T) :- ground(T), va(T).

va(send(To)) :- va_atom(To).
va(remember(S)) :- va_scope(S).
va(recall(S)) :- ( S == claude -> true ; va_scope(S) ).  % claude: ADR 0151
va(forget(S)) :- va_scope(S).
va(ask_human).
va(turn).
va(update_task).
va(tool(N, I)) :- va_atom(N), va_info(I).
va(plugin_read(Op)) :- va_atom(Op).  % plugins: ADR 0154
va(register_plugin(R)) :- va_atom(R).
va(land_plugin(C, B, S)) :- va_atom(C), va_atom(B), va_atom(S).
va(create_task(A, W)) :- va_atom(A), va_atom(W).
va(reply_task(R)) :- va_rel(R).
va(cancel_task(R)) :- va_rel(R).
va(get_task(R)) :- va_rel(R).
va(list_tasks(M)) :- memberchk(M, [mine, all]).
va(workflow(Op, [R, C])) :-  % workflow graphs: ADR 0221
    va_atom(Op), va_text(C), va_text(R), atom_string(A, R),
    memberchk(A, [read, ephemeral, project, wide, approval]).
va(finish_node(O)) :- va_atom(O).
va(channel(Op, [T, A, Taint])) :-  % channels
    va_atom(Op), va_text(T), va_text(A), va_text(Taint).
va(feedback(Op)) :- memberchk(Op, [get, list, resolve]).
va(rate_task(T)) :- va_atom(T).
va(amend_memory(T, S, Op, J)) :-
    va_atom(T), va_scope(S), memberchk(Op, [remember, forget]), va_atom(J).
va(eval_check(T, C)) :- va_atom(T), va_atom(C).
va(get_eval_item(I)) :- va_atom(I).
va(get_label_item(T)) :- va_atom(T).
va(submit_label(V)) :- va_atom(V).
va(record_finding(T)) :- va_atom(T).
va(eval_read(Op)) :-
    memberchk(Op, [findings, scorecard, runs, run, task, sample, queue, reports, calibration, self]).
va(run_eval(T, S)) :- va_atom(T), va_atom(S).
va(cancel_eval_run(R)) :- va_atom(R).
va(conclude_run(R)) :- va_atom(R).
va(close_report(R)) :- va_atom(R).
va(report_behaviour(T)) :- va_atom(T).
va(propose_change(L, H)) :- va_atom(L), va_atom(H).
va(custom_tool(N, J)) :- va_atom(N), va_atom(J).
va(other(K)) :- va_atom(K).

va_info(edit(P, D)) :- va_atom(P), va_atom(D).
va_info(bash(R, S)) :- va_atom(R), va_atom(S).
va_info(read(P, D)) :- va_atom(P), va_atom(D).
va_info(subagent(T)) :- va_atom(T).
va_info(skill(N)) :- va_atom(N).
va_info(capability(C, T, G)) :- va_atom(C), va_atom(T), va_atom(G).
va_info(none).

va_atom(A) :- ( atom(A) ; number(A) ).
va_text(T) :- ( atom(T) ; string(T) ), !.
va_scope(S) :- memberchk(S, [role, project]).
va_rel(R) :- memberchk(R, [own, below, other]).

% The clauses of a rules file's text, for the rules browser: one row
% [Line, Name/Arity, Text] per clause in file order (directives left out),
% and [error, Line, Message] where the text stops parsing.
source_clauses(Text, Rows) :-
    open_string(Text, S),
    call_cleanup(sc_loop(S, Rows), close(S)).

sc_loop(S, Rows) :-
    catch(read_term(S, T, [term_position(P)]), error(syntax_error(M), _),
          T = '$syntax'(M)),
    (   T == end_of_file -> Rows = []
    ;   T = '$syntax'(M0)
    ->  line_count(S, L0), Rows = [[error, L0, M0]]
    ;   T = (:- _) -> sc_loop(S, Rows)
    ;   \+ sc_head(T, _) -> sc_loop(S, Rows)
    ;   sc_head(T, H), functor(H, N, A), format(atom(Pr), '~w/~w', [N, A]),
        stream_position_data(line_count, P, L),
        with_output_to(atom(Tx), portray_clause(T)),
        Rows = [[L, Pr, Tx]|Rest],
        sc_loop(S, Rest)
    ).

sc_head((H :- _), H1) :- !, sc_head(H, H1).
sc_head((H --> _), H1) :- !, sc_head(H, H1).
sc_head(_:H, H1) :- !, sc_head(H, H1).
sc_head(H, H) :- callable(H).
