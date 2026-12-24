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
import type { AgentDetails as Details } from "../src/wire.ts";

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
      steps: [
        { kind: "model_call", round: 1 },
        {
          kind: "tool_call",
          name: "Bash",
          args: { command: "git push" },
          result: "denied by bash_allowed",
          decision: { decision: "deny", rule: "bash_allowed/2" },
        },
        { kind: "model_call", round: 2, text: "Pushing is not allowed." },
      ],
      stepCount: 3,
      audit: [],
    },
  ],
};

beforeEach(() => {
  vi.stubGlobal("fetch", async (path: string) =>
    path === "/api/agents/coder"
      ? new Response(JSON.stringify(details))
      : new Response(JSON.stringify({ error: "no agent" }), { status: 404 }),
  );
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
    expect(loop.getByText("Bash")).toBeTruthy();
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
    const withSub: Details = {
      ...details,
      turns: [
        {
          ...(details.turns[0] as Details["turns"][number]),
          steps: [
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
        },
      ],
    };
    vi.stubGlobal("fetch", async () => new Response(JSON.stringify(withSub)));
    render(<AgentDetails id="coder" tab="activity" onClose={() => {}} />);
    const sub = await screen.findByRole("list", { name: "Subagent steps" });
    expect(within(sub).getByText("Searching.")).toBeTruthy();
    expect(within(sub).getByText(/allow by bash_allowed/)).toBeTruthy();
    // The subagent list hangs under the Agent call, and the main reply stays outside it.
    expect(sub.closest("li")?.textContent).toMatch(/^Agent subagent Explore/);
    expect(within(sub).queryByText("Found it.")).toBeNull();
    expect(screen.getByText("Found it.")).toBeTruthy();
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
