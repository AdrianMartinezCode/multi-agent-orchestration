# DESIGN — Gate view: rules, decisions and decision traces (t_9a0c3afe)

Status: approved; build starts after backend (t_fe817464 rules restructure, then /api/gate/*) exists.

Design only. Nothing is built. The backend this needs comes after t_fe817464 (the Prolog rules reorganisation). The data contract below is what the backend should build.

Decided by the human at approval (t_055e2fec):
1. Trace recording default = **asks and denials only** (`Mode` `"non_allow"`).
2. Port badges are **12 px** (`--t-xs`, the page minimum), not 11 px; the mockup uses 12 px.

## Problem

From the baseline UX report t_e52f2188 (user: a computer scientist fluent in Prolog):

| Finding | Sev | Answered by |
|---|---|---|
| F1: the approval card gives a fixed sentence per rule, with no clause, bindings or facts, and does not show that taint changed the result | S3 | Trace view (layer strip, proof tree, facts); "Rule" row on the card |
| F2: Rules are hidden under "Raw definition" | S3 | New **Gate** tab; a top-level Rules row in the agent drawer |
| F3: only ~70 flat facts; no decide_rule, restrict, taint or team rules; files can't be opened | S3 | Rules browser: clauses in run order with file:line, facts grouped by functor/arity, "used by" |
| F4: decisions only in `/db/audit`, no filters, no links | S3 | Decisions list, filterable, each row linked both ways |
| F5: the same decision is written four ways | S2 | One notation everywhere: decision chip + `name/arity` + `#id` |
| F6: facts are not valid Prolog | S2 | Every term printed in `writeq` form |
| F7: banner and Needs-you card give no reason | S2 | One line "ask · tainted_thread/1 · Explain" |
| F8: expanded approval card clutter | S1 | Card: labelled Rule row, command shown once |

Must not get worse: approving or rejecting from the card and the Needs-you drawer (the buttons stay where they are); the transcript stays scannable (one short suffix per decision row).

## Direction

The gate becomes a first-class **Gate** view showing what the engine actually did: a four-step layer strip (decide_rule → restrict → taint → grant), which answers "why" at a glance, above a real AND/OR proof tree with Byrd ports, cuts and bindings. Failed branches are folded, the tree can be searched and stepped through, and every clause links to its source. Rules, the "what could they do" matrix and "Explain an action" share the same terms and the same `decide/4`.
Not picked: a "why" panel inside each approval card or agent drawer with no view of its own. It changes less, but it cannot hold a deep tree, gives no stable URL and leaves F4 unsolved.

## Changes

Routes (ADR 0112: add the prefix `/gate` to `web/src/route.ts` and to `PAGE_PREFIXES` in `src/server/web.ts`):

| Route | Screen |
|---|---|
| `/gate` → `/gate/decisions` | Decisions list; query `?agent=&thread=&decision=ask,deny&rule=&layer=` |
| `/gate/decisions/:id` | Trace of one decision (`:id` = audit `seq`); `?node=<nodeId>` selects a node, `?step=<n>` opens step-through mode |
| `/gate/decisions/:id/reevaluate` | Re-evaluation of the stored action |
| `/gate/rules`, `/gate/rules/:entity` | Rules browser; entity = `core:gate`, `feature:<id>`, `team:<id>`, `agent:<id>`; `?rule=<name>` opens "who is affected" |
| `/gate/matrix` | What could they do; `?tainted=1&granted=1` |
| `/gate/explain` | Explain an action (what if); `?from=<decisionId>` pre-fills it |

Components (new files in `web/src/components/`, each under ~6 KB; styles in a new `web/src/styles/gate.css` under 5 KB, imported from `styles.css` before `responsive.css`):

1. **Nav** (`Nav.tsx`): a new item "Gate" between Agents and Metrics; its count is the open asks, as today's Needs-you count is built (`selectors.ts`).
2. **GateView.tsx**: tablist Decisions · Rules · What could they do · Explain an action. Reuses the tab pattern of the Details panel (ADR 0111 item 5: `role=tablist`, arrow keys). On the right, "Traces: <mode> · Change" opens the recording setting.
3. **DecisionList.tsx**: filter row (agent `select`, thread `select`, decision segmented toggle, rule text field). Table reuses the `/db` table styles (`database.css`). Columns: `#`, Time, Agent, Action term, Decision, Rule, Layer, Thread, Trace ("Recorded" or "Not recorded").
4. **TraceView.tsx**: header (breadcrumb, decision chip, rule, meta line, "Recorded trace" or "Re-evaluation" chip, buttons "Open approval", "Open turn step", "Explain with edits"); the action term in a `sunk` block; **LayerStrip** (five cells: steps 1–4 and Result; a step that changed the decision gets a 3 px `--warn` underline and the word "changed"); a two-column grid with **ProofTree** on the left and a 340 px side column (**Selected goal** with the clause source, ±3 lines, the clause head highlighted; **Facts in force**).
5. **ProofTree.tsx**: an AND/OR tree (`role=tree`). A goal node lists the clauses it tried; a clause node lists its body goals. Each row has a twisty, a port badge (CALL, EXIT, FAIL, REDO, EXC; 12 px, decided), the goal in `writeq` with bindings in `--accent`, and a clause ref (`gate.pl:217`, `teams/dev/rules/git.pl:4`, "agent fact", "decision fact"). Cuts are a row of their own: a black left bar and "! cut at gate.pl:285: 39 remaining bash_prefix/2 alternatives pruned". Toolbar: search (goal, predicate, binding or file:line; matches get `<mark>`, ancestors open), "Show failed (N)", "Expand all", "Step through", and a toggle "Box ports" / "Clauses" (Clauses shows tried / matched / failed per clause instead of the four ports).
   - Default folding: only the path to the answer is open. Failed sibling clauses fold into one line: "▸ 21 clauses failed before gate.pl:217: 17 at head unification, 4 in the body (last: `compound_shell/1` at gate.pl:216). Show them".
   - Repeated fact calls fold into one row: "bash_prefix(builder, Prefix) ×11 tried".
   - Restrict: the `findall` result and the `foldl(stricter, …)` with the rank comparison ("rank 0 ≯ 0 → keep").
   - Step-through mode: First / Back / Next / "Next port of this goal"; "Step 14 of 58 · FAIL compound_shell(…) at gate.pl:271"; ← → keys; the tree opens and scrolls to the current goal; Esc leaves.
   - Keyboard: ↑↓ move, → opens, ← closes or goes to the parent, Enter selects (updates `?node=`), `/` focuses search.
6. **FactsPanel** (inside TraceView and RulesBrowser): `<details>` per functor/arity with a count; decision facts get a "decision" badge; facts this proof read are in `--accent` **and** listed first (not colour alone); the fact that matched is `<mark>`. "Copy as Prolog" copies all of them as `writeq` clauses ending in `.`.
7. **RulesBrowser.tsx**: reuses `ListDetail.tsx` (entity list on the left, grouped Core, Features, Teams, Agents with clause counts; a filter field that also matches predicates and rule names). Detail for an agent: restrict/3 clauses that apply (origin team or agent, file:line link), the note on `stricter/3`, "Core clauses that read <agent>'s facts", and FactsPanel. Detail for a core or feature file: its clauses in file order, grouped by predicate, each with its index ("clause 33") and line; the `decide_rule/4` group shows the cuts. A file:line link opens `/gate/rules/<entity>#L217` and scrolls to that clause.
8. **Who is affected** (in RulesBrowser, `?rule=`): the clause, "Applies to N agents" with "Through" (team:ml as member or lead, or the agent itself) and "Changed decisions, 7 days" linked to the Decisions list filtered by that rule. For a core rule: allowed and denied agents and the fact that decides it.
9. **GateMatrix.tsx**: agents as rows; columns are action kinds, each with a sample ground term under its name ("Edit sample actions" edits the terms). Toggles: Thread clean/tainted, Grant none/granted. Each cell shows a decision chip and a shortened rule name, the full rule and term in `title` plus an accessible name, and links to `/gate/explain` pre-filled. Below 700 px: one agent at a time, chosen with a select.
10. **ExplainForm.tsx**: Agent, Action term (textarea, writeq), Decision facts (one per line), "Override agent facts"; edits made against `?from=` are listed under the field ("tainted. removed · Undo"). Result: the decision and rule, "was …" when it differs from the source decision, a LayerStrip and a ProofTree. A note at the top says that nothing is stored.
11. **Recording setting** (a popover from "Traces: … · Change", also on the agent's Rules page): a segmented control Off / Asks and denials / All decisions, plus per-agent overrides. Default (decided): Asks and denials only.
12. **Entry points** (the same notation everywhere: decision chip + `name/arity` + link):
   - `ApprovalCard.tsx`: the line "Asked by …" is replaced by a labelled row **Rule**: `ask` chip, `tainted_thread/1`, "base allow by bash_allowed/2" when a later layer changed it, and the link "Explain decision #12". The command appears once, under "Full command". "Why ask" from `rule-words.ts` stays.
   - `NeedsYou.tsx`, `NeedsDrawer.tsx`, `NeedsYouBanner.tsx`: one line "ask · tainted_thread/1 · Explain".
   - `rows.ts`, `live-events.ts`, `ToolGroup.tsx`: deny and ask rows get the decision chip, the rule with its arity, and "Explain".
   - `TurnSteps.tsx` (agent drawer and SubagentRuns): "ask tainted_thread/1 · #12", linked.
   - `AgentDetails.tsx` / `AgentSections.tsx`: the Rules block moves out of "Raw definition" to a top-level row "Rules: 1 restrict/3 clause · 68 facts · Open in Gate".
   - `/db/audit`: `seq` links to `/gate/decisions/:seq`.
13. **Status** (`status.ts`, ADR 0111): add the decision words allow → ok, ask → warn, deny → bad, and kept / not recorded → neutral, so every surface takes its tone from one map. Decisions are always written as a word, never shown by colour alone.

Helpers: `web/src/gate.ts` (pure, tested): fold failed siblings, fold repeated fact calls, search with ancestor paths, step order (pre-order of ports), the layer strip from the trace summary.

### Build order (each step leaves the page working)

1. Backend (dev team, after t_fe817464): new audit columns, trace capture, the endpoints below.
2. Page A: `/gate` route and nav, Decisions list, TraceView with ProofTree, not-recorded and re-evaluation states; links from `/db/audit` and the approval card.
3. Page B: RulesBrowser with "who is affected", GateMatrix; the agent drawer's Rules row.
4. Page C: ExplainForm, the recording setting, the remaining entry points (transcript rows, turn steps, Needs you, banner).

## States

| State | What shows |
|---|---|
| Empty list (no decisions) | "No gate decisions yet. They appear here as agents act." |
| Empty after filters | "No decisions match these filters." + **Clear filters** |
| Loading trace | Header filled from the decision row; three skeleton lines; "Loading trace…" for screen readers (`aria-busy`) |
| Error | "Could not load the trace: <reason>." + **Try again** (same for rules, matrix, explain) |
| `rules_error/0` (fail closed) | deny chip + `rules_error/0`; red note "The rules failed, so the gate denied (fail closed). No clause decided this action." with the Prolog error term, the clause and file:line where it was raised, an EXC row in the tree, **Open rules/gate.pl:218**, **Re-evaluate against current rules**. A load error shows the loader's file:line message instead |
| Not recorded | Header and action term as usual; blue note "Trace not recorded." with the reason (the mode at that time) + **Re-evaluate against current rules** + "Change what gets recorded" |
| Re-evaluation | "Re-evaluation" chip in the title; yellow note "Re-evaluation, not the original trace." with time, rules version then and now, which facts were rebuilt and which were stored; "Same result as stored." or, in red, "Re-evaluation gives deny by secret_path/1; the stored decision was allow by read_only_tool/1." |
| Deep tree (> 400 nodes) | Only the path to the answer is open; note "This proof has 1,284 goals. Showing the 9 on the path to the answer." + **Expand all 1,284**; search and step-through still cover every node |
| Truncated trace (over the server's node cap) | "The trace was cut at 5,000 goals; the decision is complete, the tree after goal 5,000 is not stored." |
| Many | Decisions list paginated by `before` cursor (50 rows); facts groups with over 5 entries show 3 and "… N more" |
| Long text | Terms wrap at any character in `pre`; in table cells the action term is clamped to one line with the full term in `title`; agent and file names never truncate in the tree's ref column (it wraps under the goal on phones) |
| Narrow (390 px) | Tabs scroll horizontally; header buttons wrap under the title; the layer strip stacks; the tree indents 10 px and the clause ref goes under the goal; the side column moves below the tree behind a "Facts (57)" button; Rules: the entity list becomes a select; Matrix: one agent at a time |
| Keyboard focus | 2 px `--accent` outline at a 2 px offset on every control and on the selected tree row; tree keys as listed in Changes 5; step mode ← → |
| What-if syntax error | Under the field: "Not a valid term: syntax error at column 41." Explain stays enabled |

## Tokens

Reused: `--bg --surface --sunk --rail --ink --muted --line --border --accent --accent-ink --accent-soft --ok --ok-soft --warn --warn-soft --bad --bad-soft`, spacing `--s-1`…`--s-6`, type `--t-xs`…`--t-xl`, `--r-control --r-card`, `--mono`. Ports: EXIT `--ok`/`--ok-soft`, FAIL and EXC `--bad`/`--bad-soft`, REDO `--warn`, CALL `--muted`; bindings `--accent`; cut bar `--ink` on `--sunk`.

**No new tokens.** Port badges are `--t-xs` (12 px, the page minimum) uppercase semibold (decided at approval); the mockup uses 12 px and they fit the 52 px column (44 px on phones) without changing the layout.

## Copy

| Where | State | Text | Note |
|---|---|---|---|
| Nav | — | Gate | count: "1 ask" / "N asks" |
| Gate tabs | — | Decisions · Rules · What could they do · Explain an action | |
| Gate header | — | Traces: asks and denials · Change | mode words: off / asks and denials / all decisions |
| Trace header | — | Recorded trace / Re-evaluation | chip |
| Trace buttons | — | Open approval · Open turn step · Explain with edits | "Open approval" only when an approval exists |
| Action term label | — | Action term (`writeq`) / Action term (stored) | |
| Layer strip | — | 1 · decide_rule/4 · 2 · restrict/3 in agent:<id> · 3 · taint/6 · 4 · grant · Result; values "kept", "changed", "`granted` not asserted", "N clauses, not stricter" | |
| Tree toolbar | — | Search goals, clauses and bindings (accessible name) · N matches · Show failed (N) · Expand all · Step through · Box ports / Clauses | |
| Folded failures | — | ▸ N clauses failed before <file:line>: A at head unification, B in the body (last: <pred> at <file:line>). Show them | |
| Cut row | — | ! cut at <file:line>: N remaining <pred> alternatives pruned / N later <pred> clauses not tried | |
| Step mode | — | First goal · Back · Next · Next port of this goal · Step N of M · Exit step mode | |
| Facts panel | — | Facts in force · Copy as Prolog · decision (badge) · not asserted · … N more | hint: "For this decision and <agent>'s agent facts. Facts this proof read are listed first." |
| Not recorded | — | **Trace not recorded.** Recording was set to <mode> when this ran, and this was an <decision>. The stored action can be run again against the current rules. · Re-evaluate against current rules · Change what gets recorded | |
| Re-evaluation | — | **Re-evaluation, not the original trace.** Run <time> against rules at <hash> (the decision ran at <hash>, N files changed since). Decision facts are rebuilt from the stored action; <facts> use the values stored with the decision. Same result as stored. / Re-evaluation gives <d> by <rule>; the stored decision was <d> by <rule>. | |
| rules_error | — | The rules failed, so the gate denied (fail closed). No clause decided this action. · Open <file:line> | |
| Loading / error / deep / truncated | — | as in States | |
| Decisions list | — | Agent · Thread · All threads · Rule (placeholder "e.g. tainted_thread/1") · N of M decisions · Recorded / Not recorded | |
| Rules browser | — | Core · Features · Teams · Agents · Filter, e.g. no_heldout · restrict/3 for <agent> · can only make a decision stricter · Core clauses that read <agent>'s facts · Facts for <agent> · N static, from agent.md · What could <agent> do · <agent>'s decisions | |
| Who is affected | — | Applies to N agents · Through · Changed decisions, 7 days · "No agent is affected: no agent is in <team> and none loads this file." | |
| Matrix | — | Thread clean / tainted · Grant none / granted · Edit sample actions | |
| Explain | — | What if: runs `decide/4` against the current rules with these inputs. Nothing is stored and no agent is affected. · Agent · Action term · Decision facts · Override agent facts · Explain · Reset to decision #N · Changed from decision #N: … removed · Undo · Result · was | |
| Recording | — | Record decision traces · Off / Asks and denials / All decisions · Add an agent override | default Asks and denials (decided); hint "A full trace is 2–40 KB. Allows are about 90% of decisions." (the backend sets the real numbers) |
| Approval card | changed | Rule: <chip> <rule/arity> · base <d> by <rule> · Explain decision #N | replaces "Asked by …"; "Full command and rule" becomes "Full command" |
| Needs you card, banner | changed | <decision> · <rule/arity> · Explain | |
| Transcript row | changed | ✗ <tool> <cmd>, <deny chip> <rule/arity> · Explain | arity no longer stripped |
| Turn step | changed | <chip> <rule/arity> · #N | |
| Agent drawer | changed | Rules: N restrict/3 clauses · N facts · Open in Gate | top level |

Terms fixed: "decision" (allow / ask / deny), "rule" = `name/arity` as returned in `R`, "clause" = a source clause with file:line, "re-evaluation" (never "replay"), "trace".

## Data contract

All terms are strings in `writeq` form (`quoted(true)`), so they paste into `swipl`. Clause refs: `{ "file": "rules/gate.pl", "line": 217, "pred": "decide_rule/4", "index": 33, "origin": "core" | "feature:<id>" | "team:<id>" | "agent:<id>" }` (`index` = the clause's position within its predicate, 1-based; from `clause_property/2`).

### Stored with every decision (audit table, cheap, always on)

New columns: `facts_json` (the decision facts asserted, `string[]`), `base_decision`, `base_rule` (D0/R0 from step 1), `layer` (`decide_rule|restrict|taint|grant|error`), `rules_version` (hash), `trace_id` (nullable). Storing the decision facts always makes re-evaluation faithful even when the trace is off.

### Endpoints

```
GET  /api/gate/decisions?agent=&thread=&decision=ask,deny&rule=&layer=&before=<seq>&limit=50
  → { decisions: Decision[], next?: number }
GET  /api/gate/decisions/:id            → Decision
GET  /api/gate/decisions/:id/trace      → 200 Trace | 404 { error: "not_recorded", recordingMode: Mode }
POST /api/gate/decisions/:id/reevaluate → Explanation  (stored action + stored facts, current rules)
POST /api/gate/explain                  → Explanation
     body { agent: string, action: string /* writeq term */,
            facts?: string[] /* decision facts; replaces the derived ones */,
            agentFacts?: { add?: string[], remove?: string[] },
            from?: number /* decision id, for the diff */ }
     400 { error: "syntax", message, column }
GET  /api/gate/rules                    → { version: RulesVersion, entities: EntitySummary[] }
GET  /api/gate/rules/:entity            → Entity
GET  /api/gate/rules/affected?rule=no_heldout | ?pred=web_allowed/1 → Affected
POST /api/gate/matrix                   → Matrix
     body { agents?: string[], actions: { label: string, term: string }[], tainted: boolean, granted: boolean }
GET  /api/settings/gate-traces          → TraceSettings
PUT  /api/settings/gate-traces          ← TraceSettings
```

Everything except the PUT is read-only: explain, re-evaluate and matrix run in a fresh engine state (assert, query, retract) and write nothing to the audit.

Recording default (decided): with no stored setting, `GET /api/settings/gate-traces` returns `{ default: "non_allow", agents: {} }`, i.e. asks and denials only.

### Shapes

```ts
type D = "allow" | "ask" | "deny";
type Mode = "off" | "non_allow" | "all";

type Decision = {
  id: number;                 // audit seq
  at: string;                 // ISO time
  agent: string; threadId: string | null; messageId: string | null;
  turnId?: string; approvalId?: string;   // for the links back
  actionKind: string;         // "tool:Bash", "send_message", …
  action: string;             // writeq term, e.g. "tool('Bash',bash('git push …','git push …'))"
  decision: D; rule: string;  // final, e.g. "tainted_thread/1"
  base: { decision: D; rule: string };     // step 1
  layer: "decide_rule" | "restrict" | "taint" | "grant" | "error";
  facts: string[];            // decision facts, writeq, e.g. ["tainted","thread_hops(3)"]
  rulesVersion: string;
  traced: boolean;
};

type Explanation = {
  decision: D; rule: string;
  reEvaluation?: { at: string; rulesVersion: string; originalRulesVersion: string;
                   changedFiles: string[]; storedFacts: string[]; sameResult: boolean };
  trace: Trace;
};

type Trace = {
  decisionId?: number;
  rulesVersion: string;
  steps: LayerStep[];          // always 4, in order
  facts: { decision: string[]; agent: FactGroup[] };
  root: TraceNode;             // decide/4
  nodeCount: number; truncatedAt?: number;
  error?: { term: string; at?: ClauseRef; nodeId?: number };   // rules_error
};

type LayerStep = {
  step: "decide_rule" | "restrict" | "taint" | "grant";
  in: { decision: D; rule: string } | null;
  out: { decision: D; rule: string };
  changed: boolean;
  clause?: ClauseRef;          // the clause that gave `out`
  nodeId: number;              // jump target in the tree
  fold?: { found: string[]; steps: { item: string; acc: string; rank: [number, number]; result: string }[] }; // restrict
};

// AND/OR proof tree. A "goal" node's children are the clauses it tried
// (OR); a "clause" node's children are its body goals (AND).
type TraceNode = {
  id: number;                  // pre-order, stable within a trace
  kind: "goal" | "clause" | "fact" | "builtin" | "cut";
  goal: string;                // writeq at call
  goalAtExit?: string;         // writeq with bindings applied
  pred?: string;               // "bash_ok/2"
  module?: string;             // "user", "agent:builder"
  clause?: ClauseRef;          // for kind clause / fact
  ports: ("call" | "exit" | "fail" | "redo" | "exception")[];  // in order seen
  result: "matched" | "failed" | "exception" | "not_tried";
  failedAt?: "head" | number;  // head unification, or the child id that failed
  bindings?: { name: string; value: string }[];  // head variables after unification
  cut?: { at: ClauseRef; pruned: number; prunedPred: string }; // for kind cut
  collapsed?: { count: number; pred: string };   // server-side fold of repeated fact calls
  exception?: string;
  children: TraceNode[];
};

type FactGroup = { pred: string; facts: string[]; usedBy: string[] /* rule names */ };

type EntitySummary = { id: string; kind: "core" | "feature" | "team" | "agent";
                       label: string; clauseCount: number; error?: string };
type Entity = EntitySummary & {
  files: { path: string; hash: string; loadError?: { line: number; message: string } }[];
  clauses: { ref: ClauseRef; text: string /* portray_clause */; rule?: string; hasCut: boolean }[];
  restricts?: { ref: ClauseRef; text: string; name: string; decision: D; via: string /* "team:dev" | "agent:builder" */ }[];
  facts?: FactGroup[];         // static, from frontmatter
  readBy?: { rule: string; ref: ClauseRef; facts: string[] }[];
  members?: string[];          // team
};

type Affected = { rule: string; clause: ClauseRef; text: string;
  agents: { id: string; through: string; outcome?: D; fact?: string; changed7d: Partial<Record<D, number>> }[] };

type Matrix = { rulesVersion: string; columns: { label: string; term: string }[];
  rows: { agent: string; cells: { decision: D; rule: string; error?: string }[] }[] };

type TraceSettings = { default: Mode; agents: Record<string, Mode> };  // default "non_allow" (decided)
type RulesVersion = { hash: string; files: Record<string, string> };
```

Capture note for the backend: a meta-interpreter over `decide/4` (with `clause/2` + `clause_property/2` for file:line, cut handled explicitly) gives clause refs and cut counts more reliably than `prolog_trace_interception/4`; cap nodes (suggested 5,000) and fold repeated fact calls server-side. The choice is the dev team's.

## Mockup

- HTML: `runs/t_9a0c3afe/mockup.html` (frames 1–10: trace; step-through with failures shown; not recorded / re-evaluation / rules_error / loading / error / deep / truncated; decisions list; rules browser; who is affected; matrix; explain; entry points and recording setting; 390 px)
- `runs/t_9a0c3afe/trace-desktop.png`: frame 1, 1440 px viewport
- `runs/t_9a0c3afe/desktop-full.png`: all frames, 1440 px, full page
- `runs/t_9a0c3afe/narrow-390.png`: 390 px viewport (frame 1 reflowed; frame 10 shows the phone layouts at desktop size)

Absolute folder: `/home/amart/multi-agent-orquestration/data/worktrees/ui-designer@task@t_055e2fec/runs/t_9a0c3afe/` (screenshots re-taken after the port badges moved to 12 px; the layout did not change).

## Acceptance checks

1. The nav has a "Gate" item; `/gate`, `/gate/decisions/12`, `/gate/rules/agent:builder`, `/gate/matrix` and `/gate/explain` load on reload and on a shared link, and Back returns to the previous one.
2. On `/gate/decisions`, choosing agent builder and decision ask+deny shows only those rows; the count reads "N of M decisions"; a filter that matches nothing shows "No decisions match these filters." with Clear filters.
3. Every decision row links to `/gate/decisions/<seq>`, and `/db/audit`'s seq column links there too.
4. On a recorded ask by taint, the layer strip reads `allow bash_allowed/2` → kept → `ask tainted_thread/1` (marked "changed") → kept → `ask tainted_thread/1`.
5. Every term on the trace and rules pages is valid `writeq` text: `bash_prefix(builder,'git push').` pasted into `swipl` parses.
6. The proof tree opens with only the path to the answer expanded; failed decide_rule clauses are one line "N clauses failed before …"; "Show failed (N)" shows each with its file:line and the goal or head where it failed.
7. Each cut that fired shows as a row "! cut at <file:line>" with the number of pruned alternatives.
8. The restrict step shows the `findall` result and the `stricter/3` fold with the clause's file:line (team or agent file).
9. Searching `bash_ok` marks the matches, opens their ancestors and shows "N matches"; `?node=` in the URL selects and scrolls to that node after reload.
10. Step through: Next and → advance one port; the status line shows "Step N of M", the port and the file:line; Esc leaves step mode.
11. Selecting a node shows its clause source with its line numbers and the head line highlighted; "Copy as Prolog" copies the facts in force, each ending in `.`.
12. A decision with no trace shows "Trace not recorded." and "Re-evaluate against current rules"; clicking it shows a "Re-evaluation" chip and the note "Re-evaluation, not the original trace." with both rules versions, plus "Same result as stored." or the difference in words.
13. A `rules_error/0` decision shows deny, the Prolog error term and the file:line where it was raised, never an empty tree.
14. `/gate/rules/agent:builder` lists builder's restrict/3 clauses with their origin (team:dev or builder) and file:line links, and builder's facts grouped by functor/arity with counts.
15. `/gate/rules/team:ml?rule=no_heldout` lists every agent it applies to and through which team, each with a link to that agent's changed decisions.
16. `/gate/matrix` shows a decision word and a rule in every cell; switching Thread to tainted turns builder's Bash `git push` cell into ask `tainted_thread/1`; a cell links to Explain pre-filled.
17. On `/gate/explain?from=12`, removing `tainted.` and pressing Explain shows `allow bash_allowed/2`, "was ask tainted_thread/1", and the audit table gains no row.
18. The recording setting offers Off / Asks and denials / All decisions and per-agent overrides, with Asks and denials selected on a fresh install; with Off, new decisions show "Not recorded" in the list.
19. The approval card shows a "Rule" row with the decision chip, `tainted_thread/1` (with arity) and "Explain decision #12"; the command appears once; Approve and Reject are unchanged in place and behaviour.
20. The Needs-you drawer card and the banner show "ask · tainted_thread/1 · Explain"; transcript ask/deny rows and turn steps show the rule with its arity and link to the trace.
21. In the agent drawer, "Rules" is a top-level row (not inside Raw definition) linking to the Gate rules page.
22. At 390 px no page scrolls sideways except the tab row; the layer strip stacks; the tree shows clause refs under the goals.
23. All tree rows, toggles and buttons are reachable by keyboard with a visible 2 px focus outline; decisions and ports are written as words, never by colour alone; port badges render at 12 px.

## Out of scope

- Editing rules or facts from the page (the view is read-only; Explain changes nothing).
- Diffs between rules versions beyond "N files changed"; showing old file contents.
- How the backend captures traces (meta-interpreter or trace hook), its storage format and retention; this design fixes only the JSON it serves.
- Reach rules (`rules/reach.pl`, "Can talk to") beyond listing their clauses in the browser.
- Plan approvals in workflows (not gate decisions).
- Renaming rules in `gate.pl` (the demo seed still says `risky_in_tainted_thread/2` and `claude_tools/1`; the mockup uses today's `gate.pl` names).
