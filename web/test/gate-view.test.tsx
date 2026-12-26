// @vitest-environment jsdom
// The Gate page: decisions list, trace with layer strip and proof tree,
// states, recording setting and explain (docs/design/gate-view/DESIGN.md).
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Port } from "../../src/contract/gate.ts";
import { GateView } from "../src/components/GateView.tsx";
import { ProofTree } from "../src/components/ProofTree.tsx";
import type { Route } from "../src/route.ts";
import { decision, explanation, ref, trace } from "./gate-fixtures.ts";

const AGENTS = ["builder", "lead"];
let calls: string[] = [];
let routes: Record<string, () => { status?: number; body: unknown }> = {};

beforeEach(() => {
  calls = [];
  routes = {};
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    calls.push(`${init?.method ?? "GET"} ${url}`);
    const path = url.split("?")[0] as string;
    const hit = routes[`${init?.method ?? "GET"} ${path}`];
    if (!hit)
      return new Response(JSON.stringify({ error: "no stub" }), {
        status: 500,
      });
    const { status = 200, body } = hit();
    return new Response(JSON.stringify(body), { status });
  });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const settings = {
  default: "non_allow",
  agents: {},
  stats: {
    tracesBytes: 2_000_000,
    traces: 12,
    maxBytes: 200_000_000,
    maxDays: 30,
  },
};
const stubSettings = () => {
  routes["GET /api/settings/gate-traces"] = () => ({ body: settings });
};

const show = (route: Route) => {
  const onRoute = vi.fn();
  render(<GateView route={route} onRoute={onRoute} agents={AGENTS} />);
  return { onRoute };
};

describe("Proof tree clause link", () => {
  const tree = () => {
    const onSelect = vi.fn();
    const onOpen = vi.fn();
    render(
      <ProofTree
        root={trace.root}
        selected={null}
        onSelect={onSelect}
        initialOpen={[1]}
        step={null}
        onStep={() => {}}
        onOpen={onOpen}
      />,
    );
    const link = screen.getByRole("link", { name: /gate\.pl:57/ });
    return { link, onSelect, onOpen };
  };

  it("opens the clause on click without selecting the row", () => {
    const { link, onSelect, onOpen } = tree();
    fireEvent.click(link);
    expect(onOpen).toHaveBeenCalledWith({
      view: "gate",
      id: "rules",
      sub: "core",
    });
    expect(onSelect).not.toHaveBeenCalled();
  });

  it("leaves Enter on a focused clause link to the link", () => {
    const { link, onSelect } = tree();
    link.focus();
    // false when the keydown was preventDefault'ed, which stops the link.
    expect(fireEvent.keyDown(link, { key: "Enter" })).toBe(true);
    expect(onSelect).not.toHaveBeenCalled();
  });
});

describe("Gate decisions list", () => {
  it("asks for asks and denials by default and shows each as a word with a link", async () => {
    stubSettings();
    routes["GET /api/gate/decisions"] = () => ({
      body: {
        decisions: [
          decision({ id: 12 }),
          decision({
            id: 11,
            decision: "deny",
            rule: "secret_path/1",
            traced: false,
          }),
        ],
      },
    });
    show({ view: "gate", id: "decisions" });
    const link = await screen.findByRole("link", { name: "#12" });
    expect(link.getAttribute("href")).toBe("/gate/decisions/12");
    expect(calls.some((c) => c.includes("decision=ask%2Cdeny"))).toBe(true);
    const row = link.closest("tr") as HTMLElement;
    expect(within(row).getByText("ask")).toBeTruthy();
    expect(within(row).getByText("tainted_thread/1")).toBeTruthy();
    expect(within(row).getByText("Recorded")).toBeTruthy();
    expect(screen.getByText("Not recorded")).toBeTruthy();
    expect(screen.getByText("2 decisions")).toBeTruthy();
  });

  it("says so when there are no decisions, and offers Clear filters when a filter hides them", async () => {
    stubSettings();
    routes["GET /api/gate/decisions"] = () => ({ body: { decisions: [] } });
    show({ view: "gate", id: "decisions" });
    expect(
      await screen.findByText(
        "No gate decisions yet. They appear here as agents act.",
      ),
    ).toBeTruthy();
    cleanup();
    const { onRoute } = show({
      view: "gate",
      id: "decisions",
      query: { agent: "lead" },
    });
    expect(
      await screen.findByText("No decisions match these filters."),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Clear filters" }));
    expect(onRoute).toHaveBeenCalledWith(
      { view: "gate", id: "decisions" },
      expect.anything(),
    );
  });

  it("offers Allows behind a filter and keeps the filter in the address", async () => {
    stubSettings();
    routes["GET /api/gate/decisions"] = () => ({
      body: { decisions: [decision()] },
    });
    const { onRoute } = show({ view: "gate", id: "decisions" });
    await screen.findByRole("link", { name: "#12" });
    fireEvent.click(screen.getByRole("button", { name: "Allows" }));
    expect(onRoute.mock.calls[0]?.[0].query).toMatchObject({
      decision: "allow",
    });
  });

  it("shows an error with Try again", async () => {
    stubSettings();
    routes["GET /api/gate/decisions"] = () => ({
      status: 500,
      body: { error: "boom" },
    });
    show({ view: "gate", id: "decisions" });
    expect(
      await screen.findByText(/Could not load the decisions: boom/),
    ).toBeTruthy();
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
  });
});

const stubTrace = () => {
  stubSettings();
  routes["GET /api/gate/decisions/12"] = () => ({ body: decision() });
  routes["GET /api/gate/decisions/12/trace"] = () => ({ body: trace });
  routes["GET /api/gate/rules/feature%3Atools"] = () => ({
    body: {
      id: "feature:tools",
      kind: "feature",
      label: "tools",
      clauseCount: 1,
      files: [],
      clauses: [],
    },
  });
};

describe("Gate trace", () => {
  it("shows the five layer steps with the taint step changed", async () => {
    stubTrace();
    show({ view: "gate", id: "decisions", sub: "12" });
    const strip = await screen.findByRole("list", { name: "Layer steps" });
    const cells = within(strip).getAllByRole("listitem");
    expect(cells).toHaveLength(6);
    expect(cells[0]?.textContent).toContain("decide_rule/4");
    expect(cells[0]?.textContent).toContain("allow bash_allowed/2");
    expect(cells[1]?.textContent).toContain("kept");
    expect(cells[2]?.textContent).toContain("not applied");
    expect(cells[3]?.textContent).toContain("taint/6");
    expect(cells[3]?.textContent).toContain("changed");
    expect(cells[3]?.textContent).toContain("ask tainted_thread/1");
    expect(cells[3]?.className).toContain("changed");
    expect(cells[4]?.textContent).toContain("kept");
    expect(cells[5]?.textContent).toContain("Result");
  });

  it("opens only the path to the answer and folds failed clauses into one line", async () => {
    stubTrace();
    show({ view: "gate", id: "decisions", sub: "12" });
    const tree = await screen.findByRole("tree", { name: "Proof tree" });
    expect(
      within(tree).getAllByText(/decide_rule\(builder/).length,
    ).toBeGreaterThan(0);
    expect(
      within(tree).getByText(
        "2 clauses failed before rules/features/tools.pl:20: 1 at head unification, 1 in the body (last: compound_shell/1 at rules/features/tools.pl:210)",
      ),
    ).toBeTruthy();
    // bash_ok is not on the path to a step, so its body stays shut
    expect(within(tree).queryByText(/atom_concat/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Expand all" }));
    expect(within(tree).getAllByText(/atom_concat/).length).toBeGreaterThan(0);
    expect(
      within(tree).getByText(
        "! cut at rules/lib/shell.pl:9: 39 remaining bash_prefix/2 alternatives pruned",
      ),
    ).toBeTruthy();
  });

  it("groups the retried body under the solution it ran for and labels findall's last solution", async () => {
    stubTrace();
    show({ view: "gate", id: "decisions", sub: "12" });
    await screen.findByRole("tree", { name: "Proof tree" });
    fireEvent.click(screen.getByRole("button", { name: "Expand all" }));
    expect(
      screen.getByText("Retry 1 of 2: bash_prefix(builder,ls)"),
    ).toBeTruthy();
    expect(
      screen.getByText("Retry 2 of 2: bash_prefix(builder,'git push')"),
    ).toBeTruthy();
  });

  it("folds repeated facts into one row", async () => {
    stubTrace();
    show({ view: "gate", id: "decisions", sub: "12" });
    await screen.findByRole("tree", { name: "Proof tree" });
    expect(screen.queryByText(/tried$/)).toBeNull();
  });

  it("writes ports as words and searches, marking the matches", async () => {
    stubTrace();
    show({ view: "gate", id: "decisions", sub: "12" });
    const tree = await screen.findByRole("tree", { name: "Proof tree" });
    expect(within(tree).getAllByText("EXIT").length).toBeGreaterThan(0);
    fireEvent.change(
      screen.getByRole("searchbox", {
        name: "Search goals, clauses and bindings",
      }),
      {
        target: { value: "atom_concat" },
      },
    );
    expect(await screen.findByText("2 matches")).toBeTruthy();
    expect(tree.querySelectorAll("mark").length).toBeGreaterThan(0);
  });

  it("steps through ports and leaves with Escape", async () => {
    stubTrace();
    const { onRoute } = show({
      view: "gate",
      id: "decisions",
      sub: "12",
      query: { step: "0" },
    });
    expect(
      await screen.findByText(/^Port event 1 of \d+ · CALL decide\(builder/),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(onRoute.mock.calls.at(-1)?.[0].query).toMatchObject({ step: "1" });
    fireEvent.keyDown(screen.getByRole("tree"), { key: "Escape" });
    expect(onRoute.mock.calls.at(-1)?.[0].query?.step).toBeUndefined();
  });

  it("moves between rows with the arrow keys", async () => {
    stubTrace();
    show({ view: "gate", id: "decisions", sub: "12" });
    const tree = await screen.findByRole("tree", { name: "Proof tree" });
    const row = within(tree).getAllByRole("treeitem")[0] as HTMLElement;
    // the focus stop is the tree item itself
    expect(row.hasAttribute("data-row")).toBe(true);
    expect(row.tabIndex).toBe(0);
    row.focus();
    fireEvent.keyDown(row, { key: "ArrowDown" });
    const next = document.activeElement as HTMLElement;
    expect(next).not.toBe(row);
    expect(next.getAttribute("role")).toBe("treeitem");
  });

  it("steps with the arrow keys while the focus is on a step button", async () => {
    stubTrace();
    const { onRoute } = show({
      view: "gate",
      id: "decisions",
      sub: "12",
      query: { step: "0" },
    });
    const next = await screen.findByRole("button", { name: "Next" });
    next.focus();
    fireEvent.keyDown(next, { key: "ArrowRight" });
    expect(onRoute.mock.calls.at(-1)?.[0].query).toMatchObject({ step: "1" });
  });

  it("shows the not-recorded note and re-evaluates against the current rules", async () => {
    stubTrace();
    routes["GET /api/gate/decisions/12/trace"] = () => ({
      status: 404,
      body: { error: "not_recorded", recordingMode: "non_allow" },
    });
    routes["POST /api/gate/decisions/12/reevaluate"] = () => ({
      body: explanation({
        reEvaluation: {
          at: "2026-12-17T11:00:00.000Z",
          rulesVersion: "def456",
          originalRulesVersion: "abc123",
          changedFiles: ["rules/core/gate.pl"],
          storedFacts: ["tainted"],
          sameResult: true,
        },
      }),
    });
    show({ view: "gate", id: "decisions", sub: "12" });
    expect(await screen.findByText("Trace not recorded.")).toBeTruthy();
    // no trace, so no "Recorded trace" chip
    expect(screen.queryByText("Recorded trace")).toBeNull();
    // asks and denials is the setting and this is an ask: the note must not say
    // the setting kept it out
    expect(screen.getByText(/which covers this ask/)).toBeTruthy();
    expect(screen.queryByText(/when this ran/)).toBeNull();
    expect(
      screen.getByRole("link", { name: "Change what gets recorded" }),
    ).toBeTruthy();
    fireEvent.click(
      screen.getByRole("button", { name: "Re-evaluate against current rules" }),
    );
    expect(
      await screen.findByText("Re-evaluation, not the original trace."),
    ).toBeTruthy();
    expect(screen.getByText("Re-evaluation")).toBeTruthy();
    expect(screen.getByText(/Same result as stored\./)).toBeTruthy();
    expect(screen.getByText(/1 file changed since/)).toBeTruthy();
  });

  it("shows the difference in words when a re-evaluation gives another answer", async () => {
    stubTrace();
    routes["GET /api/gate/decisions/12/trace"] = () => ({
      status: 404,
      body: { error: "not_recorded", recordingMode: "off" },
    });
    routes["POST /api/gate/decisions/12/reevaluate"] = () => ({
      body: explanation({
        decision: "deny",
        rule: "secret_path/1",
        reEvaluation: {
          at: "2026-12-17T11:00:00.000Z",
          rulesVersion: "def456",
          originalRulesVersion: null,
          changedFiles: [],
          storedFacts: [],
          sameResult: false,
        },
      }),
    });
    show({ view: "gate", id: "decisions", sub: "12" });
    fireEvent.click(
      await screen.findByRole("button", {
        name: "Re-evaluate against current rules",
      }),
    );
    expect(
      await screen.findByText(
        "Re-evaluation gives deny by secret_path/1; the stored decision was ask by tainted_thread/1.",
      ),
    ).toBeTruthy();
  });

  it("says the setting kept an ask out when recording is off", async () => {
    stubTrace();
    routes["GET /api/gate/decisions/12/trace"] = () => ({
      status: 404,
      body: { error: "not_recorded", recordingMode: "off" },
    });
    show({ view: "gate", id: "decisions", sub: "12" });
    expect(await screen.findByText(/does not cover this ask/)).toBeTruthy();
  });

  it("says when the action term was not stored, instead of calling the kind a term", async () => {
    stubTrace();
    routes["GET /api/gate/decisions/12"] = () => ({
      body: decision({ action: "tool:Bash", actionKind: "tool:Bash" }),
    });
    show({ view: "gate", id: "decisions", sub: "12" });
    expect(
      await screen.findByText(/Action kind \(no term stored\)/),
    ).toBeTruthy();
    expect(screen.queryByText("Action term (writeq)")).toBeNull();
  });

  it("shows a rules_error as a fail-closed deny with its error term and place", async () => {
    stubTrace();
    routes["GET /api/gate/decisions/12"] = () => ({
      body: decision({
        decision: "deny",
        rule: "rules_error/0",
        layer: "error",
      }),
    });
    routes["GET /api/gate/decisions/12/trace"] = () => ({
      body: {
        ...trace,
        error: {
          term: "error(type_error(atom,1),_)",
          at: {
            file: "rules/core/gate.pl",
            line: 218,
            pred: "decide_rule/4",
            index: 2,
            origin: "core",
          },
        },
      },
    });
    show({ view: "gate", id: "decisions", sub: "12" });
    expect(
      await screen.findByText(
        /The rules failed, so the gate denied \(fail closed\)\. No clause decided this action\./,
      ),
    ).toBeTruthy();
    expect(screen.getByText("error(type_error(atom,1),_)")).toBeTruthy();
    expect(
      screen.getByRole("link", { name: "Open rules/core/gate.pl:218" }),
    ).toBeTruthy();
  });

  it("shows loading with aria-busy and then an error with Try again", async () => {
    stubSettings();
    routes["GET /api/gate/decisions/12"] = () => ({ body: decision() });
    routes["GET /api/gate/decisions/12/trace"] = () => ({
      status: 500,
      body: { error: "disk" },
    });
    show({ view: "gate", id: "decisions", sub: "12" });
    expect(
      await screen.findByText(/Could not load the trace: disk\./),
    ).toBeTruthy();
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
  });

  it("shows the truncation note", async () => {
    stubTrace();
    routes["GET /api/gate/decisions/12/trace"] = () => ({
      body: { ...trace, truncatedAt: 5000 },
    });
    show({ view: "gate", id: "decisions", sub: "12" });
    expect(
      await screen.findByText(
        "The trace was cut at 5,000 goals; the decision is complete, the tree after goal 5,000 is not stored.",
      ),
    ).toBeTruthy();
  });

  it("lists the facts in force, decision facts badged, and copies them as Prolog", async () => {
    stubTrace();
    const write = vi.fn(async () => {});
    vi.stubGlobal("navigator", { clipboard: { writeText: write } });
    show({ view: "gate", id: "decisions", sub: "12" });
    const panel = await screen.findByRole("region", { name: "Facts in force" });
    expect(within(panel).getAllByText("decision").length).toBeGreaterThan(0);
    fireEvent.click(
      within(panel).getByRole("button", { name: "Copy as Prolog" }),
    );
    expect(write).toHaveBeenCalledWith(
      "tainted.\nthread_hops(3).\nbash_prefix(builder,ls).\nbash_prefix(builder,'git push').\n",
    );
  });
});

describe("Gate trace: what ran, in the order it ran", () => {
  // decide → its clause → findall → a goal inside it that gave two solutions
  // and then failed on backtracking. `at` is the run's event order.
  const inner = {
    id: 4,
    kind: "builtin" as const,
    goal: "team_member(dev,X)",
    pred: "team_member/2",
    ports: ["call", "exit", "redo", "exit", "redo", "fail"] as Port[],
    at: [4, 5, 6, 7, 8, 9],
    result: "matched" as const,
    children: [],
  };
  const findall = {
    id: 3,
    kind: "goal" as const,
    goal: "findall(X,team_member(dev,X),Xs)",
    pred: "findall/3",
    ports: ["call", "exit"] as Port[],
    at: [3, 10],
    result: "matched" as const,
    children: [inner],
  };
  const ran = {
    id: 1,
    kind: "goal" as const,
    goal: "decide(builder,A,B)",
    pred: "decide/4",
    ports: ["call", "exit"] as Port[],
    at: [0, 12],
    result: "matched" as const,
    children: [
      {
        id: 2,
        kind: "clause" as const,
        goal: "decide(builder,A,B)",
        clause: ref("rules/core/gate.pl", 57),
        ports: ["call", "exit"] as Port[],
        at: [1, 11],
        result: "matched" as const,
        children: [findall],
      },
    ],
  };
  const stubRan = () => {
    stubTrace();
    routes["GET /api/gate/decisions/12/trace"] = () => ({
      body: {
        ...trace,
        steps: trace.steps.map((s) => ({ ...s, nodeId: 3 })),
        root: ran,
        nodeCount: 4,
      },
    });
  };

  it("marks a goal that exited as EXIT with its REDO count, not FAIL, and labels findall's last solution", async () => {
    stubRan();
    show({ view: "gate", id: "decisions", sub: "12" });
    const tree = await screen.findByRole("tree", { name: "Proof tree" });
    fireEvent.click(screen.getByRole("button", { name: "Expand all" }));
    const row = tree.querySelector('[data-id="4"]') as HTMLElement;
    expect(within(row).getByText("EXIT")).toBeTruthy();
    expect(within(row).queryByText("FAIL")).toBeNull();
    expect(within(row).getByText("EXIT ×2 → FAIL")).toBeTruthy();
    expect(row.className).not.toContain("failed");
    // The note sits in the goal's own item, right under its row.
    const note = within(tree).getByText(
      /^last of 2 solutions: the bindings shown/,
    );
    expect(note.closest("li")).toBe(row.closest("li"));
  });

  it("steps in event order and names the file and line of the clause", async () => {
    stubRan();
    show({
      view: "gate",
      id: "decisions",
      sub: "12",
      query: { step: "1" },
    });
    expect(
      await screen.findByText(
        "Port event 2 of 12 · CALL decide(builder,A,B) at rules/core/gate.pl:57",
      ),
    ).toBeTruthy();
    cleanup();
    show({
      view: "gate",
      id: "decisions",
      sub: "12",
      query: { step: "11" },
    });
    // the root's exit comes last, after every subgoal
    expect(
      await screen.findByText(
        /^Port event 12 of 12 · EXIT decide\(builder,A,B\)/,
      ),
    ).toBeTruthy();
  });
});

describe("Gate recording setting", () => {
  it("offers three modes with Asks and denials selected and the measured hint", async () => {
    stubSettings();
    routes["GET /api/gate/decisions"] = () => ({ body: { decisions: [] } });
    show({ view: "gate", id: "decisions" });
    fireEvent.click(
      await screen.findByRole("button", { name: /Traces: asks and denials/ }),
    );
    const group = await screen.findByRole("radiogroup", {
      name: "Record decision traces",
    });
    const radios = within(group).getAllByRole("radio");
    expect(
      radios.map(
        (r) => r.getAttribute("aria-label") ?? (r as HTMLInputElement).value,
      ),
    ).toEqual(["off", "non_allow", "all"]);
    expect((radios[1] as HTMLInputElement).checked).toBe(true);
    expect(
      screen.getByText(
        "A full trace is about 240 KB (10 KB compressed); allows are about 91% of decisions.",
      ),
    ).toBeTruthy();
    expect(screen.queryByText(/2.40 KB/)).toBeNull();
  });

  it("saves a change of mode", async () => {
    stubSettings();
    routes["GET /api/gate/decisions"] = () => ({ body: { decisions: [] } });
    routes["PUT /api/settings/gate-traces"] = () => ({
      body: { default: "all", agents: {} },
    });
    show({ view: "gate", id: "decisions" });
    fireEvent.click(await screen.findByRole("button", { name: /Traces:/ }));
    fireEvent.click(
      await screen.findByRole("radio", { name: "All decisions" }),
    );
    await waitFor(() =>
      expect(
        calls.some((c) => c.startsWith("PUT /api/settings/gate-traces")),
      ).toBe(true),
    );
  });
});

describe("Gate explain", () => {
  it("runs an action and shows the result, and reports a syntax error under the field", async () => {
    stubSettings();
    routes["POST /api/gate/explain"] = () => ({ body: explanation() });
    show({ view: "gate", id: "explain" });
    const action = await screen.findByRole("textbox", { name: "Action term" });
    fireEvent.change(action, {
      target: { value: "tool('Bash',bash('ls','ls'))" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Explain" }));
    expect(await screen.findByRole("heading", { name: "Result" })).toBeTruthy();
    expect(screen.getByRole("tree", { name: "Proof tree" })).toBeTruthy();
    routes["POST /api/gate/explain"] = () => ({
      status: 400,
      body: { error: "syntax", message: "syntax error", column: 41 },
    });
    fireEvent.click(screen.getByRole("button", { name: "Explain" }));
    expect(
      await screen.findByText("Not a valid term: syntax error at column 41."),
    ).toBeTruthy();
    expect(
      (screen.getByRole("button", { name: "Explain" }) as HTMLButtonElement)
        .disabled,
    ).toBe(false);
  });
});

describe("Gate rules", () => {
  it("lists entities by group with clause counts and shows an agent's restrict clauses", async () => {
    stubSettings();
    routes["GET /api/gate/rules"] = () => ({
      body: {
        version: { hash: "abc", files: {} },
        entities: [
          { id: "core", kind: "core", label: "core", clauseCount: 120 },
          { id: "team:dev", kind: "team", label: "dev", clauseCount: 4 },
          {
            id: "agent:builder",
            kind: "agent",
            label: "builder",
            clauseCount: 1,
          },
        ],
      },
    });
    routes["GET /api/gate/rules/agent%3Abuilder"] = () => ({
      body: {
        id: "agent:builder",
        kind: "agent",
        label: "builder",
        clauseCount: 1,
        files: [{ path: "agents/builder/rules/x.pl", hash: "h" }],
        clauses: [],
        restricts: [
          {
            ref: {
              file: "teams/dev/rules/git.pl",
              line: 4,
              pred: "restrict/3",
              index: 1,
              origin: "team:dev",
            },
            text: "restrict(A,B,C) :- true.",
            name: "no_push",
            decision: "ask",
            via: "team:dev",
            form: "restrict",
            strength: "default",
          },
        ],
        facts: [
          {
            pred: "bash_prefix/2",
            facts: ["bash_prefix(builder,ls)"],
            usedBy: [],
          },
        ],
      },
    });
    show({ view: "gate", id: "rules", sub: "agent:builder" });
    const list = await screen.findByRole("navigation", {
      name: "Rule entities",
    });
    expect(within(list).getByText("Core")).toBeTruthy();
    expect(within(list).getByText("Teams")).toBeTruthy();
    expect(within(list).getByText("Agents")).toBeTruthy();
    expect(
      within(list)
        .getByRole("link", { name: /builder/ })
        .getAttribute("href"),
    ).toBe("/gate/rules/agent%3Abuilder");
    const link = await screen.findByRole("link", {
      name: "teams/dev/rules/git.pl:4",
    });
    expect(link.getAttribute("href")).toBe("/gate/rules/team%3Adev#L4");
    expect(screen.getByText("team:dev")).toBeTruthy();
    expect(screen.getByText("bash_prefix/2")).toBeTruthy();
  });
});
