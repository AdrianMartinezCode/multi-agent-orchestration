// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { EvalReportView } from "../../src/contract/evals.ts";
import { AgentEvals } from "../src/components/evals/AgentEvals.tsx";
import { ReportForm } from "../src/components/evals/ReportForm.tsx";
import { TaskPanel } from "../src/components/TaskPanel.tsx";
import { OpenRouteContext } from "../src/hooks/openRoute.ts";
import type { Route } from "../src/route.ts";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const report = (o: Partial<EvalReportView> = {}): EvalReportView => ({
  id: "rp_new1",
  target: "builder",
  tasks: [],
  kind: "bug",
  what: "x",
  expected: null,
  reporter: "human",
  status: "open",
  investigation_task: null,
  verdict: null,
  created_at: "2026-12-20T10:00:00.000Z",
  ...o,
});

type Sent = { url: string; body: Record<string, unknown> };
/** Answers POST /api/evals/reports with `answer` and records what was sent. */
const post = (answer: { status?: number; body: unknown }): Sent[] => {
  const sent: Sent[] = [];
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    sent.push({ url, body: JSON.parse(String(init?.body ?? "{}")) });
    return new Response(JSON.stringify(answer.body), {
      status: answer.status ?? 200,
    });
  });
  return sent;
};

const form = (props: Partial<Parameters<typeof ReportForm>[0]> = {}) => {
  const onClose = vi.fn();
  const routes: Route[] = [];
  render(
    <OpenRouteContext.Provider value={(r) => routes.push(r)}>
      <ReportForm
        target="builder"
        targetName="builder"
        taskId="t_9f2c41a0"
        onClose={onClose}
        {...props}
      />
    </OpenRouteContext.Provider>,
  );
  return { onClose, routes };
};
const kind = (name: RegExp | string) =>
  screen.getByRole("radio", { name }) as HTMLInputElement;
const fill = (what: string, expected = "") => {
  fireEvent.change(screen.getByLabelText("What happened"), {
    target: { value: what },
  });
  if (expected)
    fireEvent.change(screen.getByLabelText("Expected (optional)"), {
      target: { value: expected },
    });
};

describe("the Report behaviour form", () => {
  it("says what it is about and picks no kind by default", () => {
    form();
    expect(
      screen.getByRole("heading", { name: "Report behaviour" }),
    ).toBeTruthy();
    expect(screen.getByText(/About/).textContent).toBe(
      "About builder · task t_9f2c41a0",
    );
    for (const r of screen.getAllByRole("radio"))
      expect((r as HTMLInputElement).checked).toBe(false);
  });

  it("puts the cost where the choice is made", () => {
    form();
    const costly = screen.getByRole("group", {
      name: "Starts an investigation now, up to about $3",
    });
    expect(
      within(costly)
        .getAllByRole("radio")
        .map((r) => r.getAttribute("value")),
    ).toEqual(["bug", "bad-decision", "regression"]);
    const free = screen.getByRole("group", {
      name: "Waits for the weekly review, no cost now",
    });
    expect(
      within(free)
        .getAllByRole("radio")
        .map((r) => r.getAttribute("value")),
    ).toEqual(["suspicious", "other"]);
    expect(
      screen.getByText("Did something wrong or broke something"),
    ).toBeTruthy();
    expect(screen.getByText("Looks off, not sure yet")).toBeTruthy();
    expect(
      screen.getByText(
        "If builder already has an investigation open, this report joins it at no extra cost. A second report on builder within 7 days also starts one.",
      ),
    ).toBeTruthy();
  });

  it("moves focus to the first kind when it opens", () => {
    form();
    expect(document.activeElement).toBe(kind("Bug"));
  });

  it("names the submit after the kind", () => {
    form();
    expect(screen.getByRole("button", { name: "Send report" })).toBeTruthy();
    fireEvent.click(kind("Bug"));
    expect(
      screen.getByRole("button", { name: "Send and investigate" }),
    ).toBeTruthy();
    fireEvent.click(kind("Regression"));
    expect(
      screen.getByRole("button", { name: "Send and investigate" }),
    ).toBeTruthy();
    fireEvent.click(kind("Other"));
    expect(screen.getByRole("button", { name: "Send report" })).toBeTruthy();
  });

  it("asks for what happened and sends nothing without it", () => {
    const sent = post({ body: { report: report(), outcome: "opened" } });
    form();
    fireEvent.click(kind("Other"));
    fireEvent.click(screen.getByRole("button", { name: "Send report" }));
    expect(screen.getByText("Say what happened.")).toBeTruthy();
    expect(
      screen.getByLabelText("What happened").getAttribute("aria-invalid"),
    ).toBe("true");
    expect(sent).toEqual([]);
  });

  it("asks for a kind too", () => {
    const sent = post({ body: { report: report(), outcome: "opened" } });
    form();
    fill("It looked wrong");
    fireEvent.click(screen.getByRole("button", { name: "Send report" }));
    expect(screen.getByText("Pick a kind.")).toBeTruthy();
    expect(sent).toEqual([]);
  });

  it("posts the target, kind, text and cited task", async () => {
    const sent = post({
      body: { report: report(), outcome: "opened" },
    });
    form();
    fireEvent.click(kind("Suspicious"));
    fill("  It skipped the tests  ", "It runs them");
    fireEvent.click(screen.getByRole("button", { name: "Send report" }));
    await screen.findByRole("status");
    expect(sent).toEqual([
      {
        url: "/api/evals/reports",
        body: {
          target: "builder",
          kind: "suspicious",
          what: "It skipped the tests",
          expected: "It runs them",
          task_ids: ["t_9f2c41a0"],
        },
      },
    ]);
  });

  it("leaves out the expected text and the task when there are none", async () => {
    const sent = post({ body: { report: report(), outcome: "opened" } });
    form({
      target: "team:dev",
      targetName: "Software development",
      taskId: undefined,
    });
    expect(screen.getByText(/About/).textContent).toBe(
      "About Software development",
    );
    fireEvent.click(kind("Other"));
    fill("Odd");
    fireEvent.click(screen.getByRole("button", { name: "Send report" }));
    await screen.findByRole("status");
    expect(sent[0]?.body).toEqual({
      target: "team:dev",
      kind: "other",
      what: "Odd",
    });
  });

  it("shows the server's message and keeps the text on a 400", async () => {
    post({ status: 400, body: { error: "no task t_9f2c41a0" } });
    form();
    fireEvent.click(kind("Bug"));
    fill("Pushed without tests", "Run them");
    fireEvent.click(
      screen.getByRole("button", { name: "Send and investigate" }),
    );
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain(
      "Couldn't send the report: no task t_9f2c41a0.",
    );
    expect(
      (screen.getByLabelText("What happened") as HTMLTextAreaElement).value,
    ).toBe("Pushed without tests");
    expect(
      (screen.getByLabelText("Expected (optional)") as HTMLTextAreaElement)
        .value,
    ).toBe("Run them");
    expect(kind("Bug").checked).toBe(true);
    // The buttons work again.
    expect(
      (
        screen.getByRole("button", {
          name: "Send and investigate",
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(false);
  });

  it("says Sending… and disables both buttons while it waits", async () => {
    let release: (r: Response) => void = () => {};
    vi.stubGlobal("fetch", () => new Promise<Response>((r) => (release = r)));
    form();
    fireEvent.click(kind("Other"));
    fill("Odd");
    fireEvent.click(screen.getByRole("button", { name: "Send report" }));
    const sending = await screen.findByRole("button", { name: "Sending…" });
    expect((sending as HTMLButtonElement).disabled).toBe(true);
    expect(
      (screen.getByRole("button", { name: "Cancel" }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
    release(
      new Response(JSON.stringify({ report: report(), outcome: "opened" })),
    );
    await screen.findByRole("status");
  });

  it("says an investigation started and links it", async () => {
    post({
      body: {
        report: report({
          status: "investigating",
          investigation_task: "t_inv1",
        }),
        outcome: "investigating",
      },
    });
    form();
    fireEvent.click(kind("Bug"));
    fill("Broke it");
    fireEvent.click(
      screen.getByRole("button", { name: "Send and investigate" }),
    );
    const panel = await screen.findByRole("status");
    expect(panel.textContent).toContain(
      "Report sent. An investigation started.",
    );
    expect(panel.textContent).toContain("for eval-lead, budget $3");
    expect(
      within(panel).getByRole("link", { name: "t_inv1" }).getAttribute("href"),
    ).toBe("/tasks/t_inv1");
    expect(screen.queryByLabelText("What happened")).toBeNull();
  });

  it("says the report joined the investigation already open", async () => {
    post({
      body: {
        report: report({
          status: "investigating",
          investigation_task: "t_inv2",
        }),
        outcome: "joined",
      },
    });
    form({ targetName: "Builder" });
    fireEvent.click(kind("Bug"));
    fill("Again");
    fireEvent.click(
      screen.getByRole("button", { name: "Send and investigate" }),
    );
    const panel = await screen.findByRole("status");
    expect(panel.textContent).toContain(
      "Report sent. It joined the investigation already open on Builder.",
    );
    expect(panel.textContent).toContain("No extra cost.");
    expect(within(panel).getByRole("link", { name: "t_inv2" })).toBeTruthy();
  });

  it("says the report waits for the weekly review", async () => {
    post({
      body: { report: report({ kind: "suspicious" }), outcome: "opened" },
    });
    form();
    fireEvent.click(kind("Suspicious"));
    fill("Looks off");
    fireEvent.click(screen.getByRole("button", { name: "Send report" }));
    const panel = await screen.findByRole("status");
    expect(panel.textContent).toContain(
      "Report sent. It waits for the weekly review.",
    );
    expect(panel.classList.contains("warn")).toBe(false);
  });

  it("shows the server's warning as text when no investigation started", async () => {
    const warning =
      "recorded, but its investigation did not start: no agent eval-lead to investigate <b>x</b>";
    post({ body: { report: report(), outcome: "opened", warning } });
    form();
    fireEvent.click(kind("Bug"));
    fill("Broke it");
    fireEvent.click(
      screen.getByRole("button", { name: "Send and investigate" }),
    );
    const panel = await screen.findByRole("status");
    expect(panel.textContent).toContain(
      "Report recorded, but no investigation started.",
    );
    expect(panel.textContent).toContain(warning);
    expect(panel.textContent).toContain("It waits for the weekly review.");
    expect(panel.textContent).not.toContain("Report sent");
    expect(panel.classList.contains("warn")).toBe(true);
    expect(panel.querySelector("b")).toBeNull();
    expect(panel.textContent).not.toContain("daily limit");
  });

  it("View report opens the report's row, Close closes the panel", async () => {
    post({ body: { report: report({ id: "rp_zz" }), outcome: "opened" } });
    const { onClose, routes } = form();
    fireEvent.click(kind("Other"));
    fill("Odd");
    fireEvent.click(screen.getByRole("button", { name: "Send report" }));
    await screen.findByRole("status");
    fireEvent.click(screen.getByRole("button", { name: "View report" }));
    expect(routes).toEqual([
      { view: "evals", id: "reports", query: { report: "rp_zz" } },
    ]);
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("closes on Cancel and on Escape", () => {
    const { onClose } = form();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onClose).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(screen.getByLabelText("What happened"), {
      key: "Escape",
    });
    expect(onClose).toHaveBeenCalledTimes(2);
  });
});

describe("where the form opens", () => {
  const task = (state: string) => ({
    task: {
      id: "t_9f2c41a0",
      agent: "builder",
      requestedBy: "human",
      thread: "task:t_9f2c41a0",
      input: "do it",
      state,
      costUsd: 0,
      createdAt: "2026-12-01T10:00:00.000Z",
      updatedAt: "2026-12-01T10:00:00.000Z",
    },
    events: [],
    children: [],
    chain: [],
  });

  beforeEach(() => {
    vi.stubGlobal(
      "EventSource",
      class {
        addEventListener() {}
        close() {}
      },
    );
  });

  it.each(["working", "completed"])(
    "opens under a %s task's header, left of Open thread, and Escape returns focus",
    async (state) => {
      vi.stubGlobal(
        "fetch",
        async () => new Response(JSON.stringify(task(state))),
      );
      render(
        <TaskPanel
          id="t_9f2c41a0"
          teams={[]}
          onTask={() => {}}
          onThread={() => {}}
          onError={() => {}}
          onChanged={() => {}}
        />,
      );
      const trigger = await screen.findByRole("button", {
        name: "Report behaviour",
      });
      const buttons = screen.getAllByRole("button").map((b) => b.textContent);
      expect(buttons.indexOf("Report behaviour")).toBe(
        buttons.indexOf("Open thread") - 1,
      );
      expect(trigger.getAttribute("aria-expanded")).toBe("false");
      fireEvent.click(trigger);
      expect(trigger.getAttribute("aria-expanded")).toBe("true");
      expect(screen.getByText(/^About builder · task t_9f2c41a0/)).toBeTruthy();
      expect(document.activeElement).toBe(kind("Bug"));
      fireEvent.keyDown(screen.getByLabelText("What happened"), {
        key: "Escape",
      });
      expect(screen.queryByLabelText("What happened")).toBeNull();
      expect(trigger.getAttribute("aria-expanded")).toBe("false");
      expect(document.activeElement).toBe(trigger);
    },
  );

  const scorecard = (target: string) => ({
    since: null,
    bucket: "week",
    scorecards: [
      {
        target,
        profile: "coder",
        dimensions: ["success"],
        total: {
          week: "all",
          tasks: 3,
          canceled: 0,
          success: {
            n: 3,
            pass: 3,
            rate: 1,
            lo: 0.4,
            hi: 1,
            failed: 0,
            low: false,
          },
        },
        weeks: [],
        versions: [],
      },
    ],
    errors: [],
  });

  it.each([
    ["builder", "Builder", "builder"],
    ["team:dev", "Software development", "team:dev"],
  ])(
    "puts the button on the Evals tab of %s, before the range",
    async (target, name, expected) => {
      const sent: Sent[] = [];
      vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
        if (init?.method === "POST") {
          sent.push({ url, body: JSON.parse(String(init.body)) });
          return new Response(
            JSON.stringify({ report: report(), outcome: "opened" }),
          );
        }
        return String(url).startsWith("/api/evals/reports")
          ? new Response(JSON.stringify({ reports: [] }))
          : new Response(JSON.stringify(scorecard(target)));
      });
      const { container } = render(<AgentEvals target={target} name={name} />);
      const trigger = await screen.findByRole("button", {
        name: "Report behaviour",
      });
      const bar = container.querySelector(".ev-bar") as HTMLElement;
      expect(bar.contains(trigger)).toBe(true);
      expect(
        trigger.compareDocumentPosition(
          bar.querySelector(".mx-range") as Element,
        ) & Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
      fireEvent.click(trigger);
      expect(screen.getByText(new RegExp(`^About ${name}`)).textContent).toBe(
        `About ${name}`,
      );
      fireEvent.click(kind("Other"));
      fill("Odd");
      fireEvent.click(screen.getByRole("button", { name: "Send report" }));
      await screen.findByRole("status");
      expect(sent[0]?.body).toEqual({
        target: expected,
        kind: "other",
        what: "Odd",
      });
    },
  );

  it("shows no Behaviour reports card when the target has none", async () => {
    vi.stubGlobal("fetch", async (url: string) =>
      String(url).startsWith("/api/evals/reports")
        ? new Response(JSON.stringify({ reports: [] }))
        : new Response(JSON.stringify(scorecard("builder"))),
    );
    render(<AgentEvals target="builder" name="Builder" />);
    await screen.findByRole("button", { name: "Report behaviour" });
    await waitFor(() =>
      expect(screen.queryByLabelText("Behaviour reports")).toBeNull(),
    );
  });
});
