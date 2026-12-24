// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AgentDetails } from "../src/components/AgentDetails.tsx";
import type { AgentDetails as Details, TurnStep } from "../src/wire.ts";

const details: Details = {
  id: "coder",
  workflows: [],
  memory: { dir: "data/memory/coder", role: [], projects: [] },
  definition: {
    frontmatter: {
      id: "coder",
      name: "Coder",
      route: "claude-code",
      runner: "claude-cli",
      workspace: "/repo",
      canMessage: ["planner", "researcher"],
      bash: ["ls", "git status"],
      web: false,
      subagentDefs: [
        { name: "research-worker", description: "reads", prompt: "p" },
      ],
      skills: [{ name: "plan-search", description: "plans" }],
      capabilities: [{ name: "browser", options: null }],
    },
    systemPrompt: "You write code.",
    soul: "# Soul: Coder\n\n**Stance.** Plain code over clever code.",
    user: "",
  },
  rules: {
    facts: [
      "agent(coder)",
      "route(coder, claude_code)",
      "bash_prefix(coder, ls)",
    ],
    reaches: ["planner", "researcher"],
    files: ["gate.pl", "limits.pl"],
  },
  sessions: [
    {
      thread: "t1",
      sessionId: "sess-1",
      promptHash: "h",
      updatedAt: "2026-12-01T10:00:00.000Z",
    },
  ],
  pending: [
    {
      id: "m9",
      thread: "t2",
      from: "planner",
      to: "coder",
      kind: "tell",
      body: "Fix the bug\nin hello.js",
      hops: 1,
      createdAt: "2026-12-01T10:01:00.000Z",
      status: "queued",
      attempts: 0,
    },
  ],
  live: [],
  approvals: [
    {
      id: "ab12cd34",
      agent: "coder",
      thread: "t3",
      messageId: "m8",
      action: "tool:Bash",
      args: { command: "git status" },
      key: "k",
      rule: "tainted_thread/1",
      status: "pending",
      createdAt: "2026-12-01T10:02:00.000Z",
    },
  ],
  instances: [
    {
      agent: "coder",
      thread: "t5",
      folder: "coder@t5",
      branch: "agent/coder@t5",
      ahead: 2,
      dirty: false,
      pending: 0,
      running: true,
      kept: false,
    },
  ],
  turns: [
    {
      messageId: "m1",
      thread: "t1",
      from: "planner",
      trigger: "Run the tests",
      output: "All **green**.",
      at: "2026-12-01T10:00:00.000Z",
      stepCount: 3,
      audit: [],
    },
  ],
};

const turnSteps: TurnStep[] = [
  { kind: "model_call", round: 1 },
  {
    kind: "tool_call",
    name: "Bash",
    args: { command: "git push" },
    result: "denied by bash_allowed",
    decision: { decision: "deny", rule: "bash_allowed/2" },
  },
  { kind: "model_call", round: 2, text: "Pushing is not allowed." },
];

/** Serves the agent and a turn's steps; returns the paths asked for. */
function serve(
  d: Details,
  stepsOf: Record<string, TurnStep[]> = { m1: turnSteps },
): string[] {
  const asked: string[] = [];
  vi.stubGlobal("fetch", async (path: string) => {
    asked.push(path);
    if (path === `/api/agents/${d.id}`) return new Response(JSON.stringify(d));
    const m = /^\/api\/agents\/[^/]+\/turns\/([^/]+)\/steps$/.exec(path);
    const found = m?.[1] ? stepsOf[m[1]] : undefined;
    if (found) return new Response(JSON.stringify(found));
    const error = m ? "no such turn of this agent" : "no agent";
    return new Response(JSON.stringify({ error }), { status: 404 });
  });
  return asked;
}

/**
 * Sets the open attribute and waits for the toggle event jsdom queues for it,
 * as a browser does. Never dispatch one by hand: jsdom delivers its own, so
 * the component would see two.
 */
async function setOpen(el: HTMLDetailsElement, open: boolean): Promise<void> {
  const toggled = new Promise<void>((resolve) =>
    el.addEventListener("toggle", () => resolve(), { once: true }),
  );
  el.open = open;
  await toggled;
}

/** Opens a turn the way the browser does. */
async function openTurn(summary: RegExp): Promise<HTMLDetailsElement> {
  const el = screen.getByText(summary).closest("details") as HTMLDetailsElement;
  await setOpen(el, true);
  return el;
}

beforeEach(() => {
  serve(details);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("AgentDetails", () => {
  it("shows definition, rules, sessions, pending work and the loop", async () => {
    render(<AgentDetails id="coder" onClose={() => {}} />);
    const dialog = await screen.findByRole("dialog", { name: "Agent coder" });
    const section = (name: string) =>
      within(within(dialog).getByRole("region", { name }));

    expect(section("Definition").getByText("planner, researcher")).toBeTruthy();
    expect(section("Definition").getByText("You write code.")).toBeTruthy();
    expect(section("Rules").getByText("bash_prefix(coder, ls)")).toBeTruthy();
    expect(
      section("Rules").getByText("Rule files: rules/gate.pl, rules/limits.pl"),
    ).toBeTruthy();
    // "Waiting on you" reads the page's own state (what the cards show), not
    // the fetched copy, so it never says "Nothing waiting" next to a card.
    expect(
      section("Waiting on you").getByText("Nothing waiting."),
    ).toBeTruthy();
    expect(section("Role").getByText("No description.")).toBeTruthy();
    // Memory is its own tab; nothing of it shows on Overview.
    expect(within(dialog).queryByRole("region", { name: "Memory" })).toBeNull();
    fireEvent.click(screen.getByRole("tab", { name: /Memory/ }));
    const memory = within(dialog).getByRole("region", { name: "Memory" });
    expect(memory.closest("details")).toBeNull();
    expect(
      within(memory).getByRole("heading", { name: "Memory", level: 3 }),
    ).toBeTruthy();
    expect(
      section("Memory").getByText(
        "No notes yet. The agent saves them with remember while it works.",
      ),
    ).toBeTruthy();
    expect(memory.textContent).not.toContain("data/memory/coder");
    fireEvent.click(screen.getByRole("tab", { name: /Activity/ }));
    expect(section("Sessions").getByText("sess-1")).toBeTruthy();
    expect(section("Queued").getByText(/in t2: Fix the bug$/)).toBeTruthy();

    const loop = section("Loop");
    expect(loop.getByText(/in t1: Run the tests/)).toBeTruthy();
    await openTurn(/in t1: Run the tests/);
    expect(await loop.findByText("Bash")).toBeTruthy();
    expect(loop.getByText(/git push · deny by bash_allowed/)).toBeTruthy();
    expect(loop.getByText("Pushing is not allowed.")).toBeTruthy();
    expect(loop.getByText("green").tagName).toBe("STRONG");
  });

  it("shows the role, the soul and readable frontmatter", async () => {
    render(<AgentDetails id="coder" onClose={() => {}} />);
    const dialog = await screen.findByRole("dialog", { name: "Agent coder" });
    const def = within(
      within(dialog).getByRole("region", { name: "Definition" }),
    );
    expect(def.getByRole("heading", { name: "Role" })).toBeTruthy();
    expect(def.queryByRole("heading", { name: "Prompt" })).toBeNull();
    const soul = within(def.getByRole("region", { name: "Soul" }));
    expect(soul.getByText("Stance.").tagName).toBe("STRONG");
    expect(soul.getByText(/Plain code over clever code/)).toBeTruthy();
    expect(def.getByText("research-worker")).toBeTruthy();
    expect(def.getByText("plan-search")).toBeTruthy();
    expect(def.getByText("browser")).toBeTruthy();
    expect(dialog.textContent).not.toContain("[object Object]");
    expect(dialog.textContent).not.toContain("msg:m42");
  });

  it("says when the agent has no soul", async () => {
    const noSoul: Details = {
      ...details,
      definition: {
        ...(details.definition as object),
        soul: "",
      } as Details["definition"],
    };
    vi.stubGlobal("fetch", async () => new Response(JSON.stringify(noSoul)));
    render(<AgentDetails id="coder" onClose={() => {}} />);
    const soul = await screen.findByRole("region", { name: "Soul" });
    expect(within(soul).getByText(/No SOUL.md/)).toBeTruthy();
  });

  it("nests a subagent's steps under the call that started it", async () => {
    serve(details, {
      m1: [
        { kind: "model_call", round: 1 },
        {
          kind: "tool_call",
          id: "a1",
          name: "Agent",
          args: { subagent_type: "Explore", prompt: "find it" },
          decision: { decision: "allow", rule: "subagent_allowed/1" },
        },
        { kind: "model_call", round: 1, parent: "a1", text: "Searching." },
        {
          kind: "tool_call",
          id: "b1",
          parent: "a1",
          name: "Bash",
          args: { command: "ls" },
          decision: { decision: "allow", rule: "bash_allowed/2" },
        },
        { kind: "model_call", round: 2, text: "Found it." },
      ],
    });
    render(<AgentDetails id="coder" tab="activity" onClose={() => {}} />);
    await screen.findByText(/in t1: Run the tests/);
    await openTurn(/in t1: Run the tests/);
    const sub = await screen.findByRole("list", { name: "Subagent steps" });
    expect(within(sub).getByText("Searching.")).toBeTruthy();
    expect(within(sub).getByText(/allow by bash_allowed/)).toBeTruthy();
    // The subagent list hangs under the Agent call, and the main reply stays outside it.
    expect(sub.closest("li")?.textContent).toMatch(/^Agent subagent Explore/);
    expect(within(sub).queryByText("Found it.")).toBeNull();
    expect(screen.getByText("Found it.")).toBeTruthy();
  });

  it("fetches a turn's steps once, when it is first opened", async () => {
    const asked = serve(details);
    const stepPath = "/api/agents/coder/turns/m1/steps";
    // Hold the steps request, so the loading line stays on screen until released.
    const served = globalThis.fetch;
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    vi.stubGlobal("fetch", async (path: string) => {
      if (path === stepPath) await gate;
      return served(path);
    });
    render(<AgentDetails id="coder" tab="activity" onClose={() => {}} />);
    await screen.findByText(/in t1: Run the tests/);
    expect(asked).not.toContain(stepPath);
    expect(screen.queryByText("Pushing is not allowed.")).toBeNull();

    const el = await openTurn(/in t1: Run the tests/);
    expect(await screen.findByText("Loading steps…")).toBeTruthy();
    release();
    expect(await screen.findByText("Pushing is not allowed.")).toBeTruthy();
    expect(screen.getByText(/git push · deny by bash_allowed/)).toBeTruthy();
    expect(screen.queryByText("Loading steps…")).toBeNull();

    // Close and open again: the steps are kept, nothing is asked twice.
    await setOpen(el, false);
    await setOpen(el, true);
    expect(screen.getByText("Pushing is not allowed.")).toBeTruthy();
    expect(asked.filter((p) => p === stepPath)).toHaveLength(1);
  });

  it("says why the steps did not load, and asks again on the next open", async () => {
    const asked = serve(details, {});
    render(<AgentDetails id="coder" tab="activity" onClose={() => {}} />);
    await screen.findByText(/in t1: Run the tests/);
    const el = await openTurn(/in t1: Run the tests/);
    expect(
      await screen.findByText(/Could not load steps: no such turn/),
    ).toBeTruthy();

    expect(asked.filter((p) => p.endsWith("/steps"))).toHaveLength(1);

    const again = serve(details);
    await setOpen(el, false);
    await setOpen(el, true);
    expect(await screen.findByText("Pushing is not allowed.")).toBeTruthy();
    expect(screen.queryByText(/Could not load steps/)).toBeNull();
    expect(again.filter((p) => p.endsWith("/steps"))).toHaveLength(1);
  });

  it("shows the hint for a turn without steps and fetches nothing", async () => {
    const empty: Details = {
      ...details,
      turns: [
        { ...(details.turns[0] as Details["turns"][number]), stepCount: 0 },
      ],
    };
    const asked = serve(empty);
    render(<AgentDetails id="coder" tab="activity" onClose={() => {}} />);
    await screen.findByText(/in t1: Run the tests/);
    expect(screen.getByText(/No steps stored/)).toBeTruthy();
    await openTurn(/in t1: Run the tests/);
    expect(screen.queryByText("Loading steps…")).toBeNull();
    expect(asked.filter((p) => p.endsWith("/steps"))).toHaveLength(0);
  });

  it("lists instance worktrees", async () => {
    render(<AgentDetails id="coder" tab="activity" onClose={() => {}} />);
    const box = await screen.findByRole("region", { name: "Instances" });
    expect(within(box).getByText("agent/coder@t5")).toBeTruthy();
    expect(within(box).getByText("running")).toBeTruthy();
    expect(within(box).getByText("2")).toBeTruthy();
  });

  it("closes on Escape and on the close button", async () => {
    const onClose = vi.fn();
    render(<AgentDetails id="coder" onClose={onClose} />);
    await screen.findByRole("dialog");
    act(() => {
      fireEvent.keyDown(window, { key: "Escape" });
    });
    fireEvent.click(screen.getByText("Close"));
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it("shows the error for an unknown agent", async () => {
    render(<AgentDetails id="ghost" onClose={() => {}} />);
    expect(await screen.findByText("no agent")).toBeTruthy();
  });
});
