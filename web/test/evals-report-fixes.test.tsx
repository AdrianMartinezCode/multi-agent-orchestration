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
import { NeedsYou } from "../src/components/NeedsYou.tsx";
import { unseenVerdicts, useSeen } from "../src/evalsSeen.ts";
import { initialState } from "../src/model.ts";
import type { Question } from "../src/wire.ts";

beforeEach(() => localStorage.clear());
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const rep = (o: Partial<EvalReportView> & { id: string }): EvalReportView => ({
  target: "builder",
  tasks: [],
  kind: "bug",
  what: "Skipped the tests",
  expected: null,
  reporter: "human",
  status: "open",
  investigation_task: null,
  verdict: null,
  created_at: "2026-12-20T10:00:00.000Z",
  ...o,
});
const closed = (id: string) =>
  rep({
    id,
    status: "closed",
    investigation_task: "t_inv00001",
    verdict: {
      verdict: "confirmed",
      severity: "high",
      summary: `Verdict ${id}`,
      closed_at: "2026-12-21T09:30:00.000Z",
    },
  });

const asks: Question = {
  id: "q1",
  agent: "lead",
  thread: "t1",
  messageId: "m-q1",
  question: "Which one?",
  options: ["Build", "Skip"],
  multiple: false,
  status: "pending",
  createdAt: "2026-12-01T10:00:00.000Z",
};

// Like App: the verdicts follow what the human has read.
function Live({ reports }: { reports: EvalReportView[] }) {
  const seen = useSeen();
  return (
    <NeedsYou
      state={{ ...initialState, questions: [asks] }}
      onDecide={() => {}}
      onAnswer={() => {}}
      onAnswerTask={async () => {}}
      onSelect={() => {}}
      onOpenTask={() => {}}
      verdicts={unseenVerdicts(reports, seen)}
      onOpenReport={() => {}}
    />
  );
}

describe("Needs you: focus after Mark read", () => {
  const markRead = (n: number) =>
    screen.getAllByRole("button", { name: "Mark read" })[n] as HTMLElement;

  it("lands on the next report's Mark read, never on the question's answer", () => {
    render(<Live reports={[closed("rp_1"), closed("rp_2")]} />);
    fireEvent.click(markRead(0));
    const card = screen.getByRole("region", {
      name: /verdict on your report about builder/,
    });
    expect(document.activeElement).toBe(
      within(card).getByRole("button", { name: "Mark read" }),
    );
    expect(within(card).getByText("Verdict rp_2")).toBeTruthy();
    expect((document.activeElement as HTMLElement).textContent).not.toBe(
      "Build",
    );
  });

  it("lands on the list, not on an answer, when the last report is read", () => {
    render(<Live reports={[closed("rp_1")]} />);
    fireEvent.click(markRead(0));
    const active = document.activeElement as HTMLElement;
    expect(active.textContent).not.toBe("Build");
    expect(active.tagName).not.toBe("BUTTON");
    expect(active.tagName).not.toBe("TEXTAREA");
    expect(active).toBe(screen.getByRole("region", { name: "Needs you" }));
  });
});

describe("the form, after a failed submit", () => {
  const form = () =>
    render(
      <ReportForm target="builder" targetName="builder" onClose={() => {}} />,
    );
  const submit = () =>
    fireEvent.click(screen.getByRole("button", { name: "Send report" }));

  it("moves focus to the kind when none is picked, and ties the error to it", () => {
    form();
    submit();
    const bug = screen.getByRole("radio", { name: "Bug" });
    expect(document.activeElement).toBe(bug);
    const error = screen.getByText("Pick a kind.");
    expect(bug.getAttribute("aria-invalid")).toBe("true");
    expect(bug.getAttribute("aria-describedby")).toContain(error.id);
  });

  it("moves focus to What happened when only that is missing", () => {
    form();
    fireEvent.click(screen.getByRole("radio", { name: "Other" }));
    submit();
    const what = screen.getByLabelText("What happened");
    expect(document.activeElement).toBe(what);
    expect(what.getAttribute("aria-invalid")).toBe("true");
    expect(what.getAttribute("aria-describedby")).toBe(
      screen.getByText("Say what happened.").id,
    );
  });

  it("announces a server error as an alert", async () => {
    vi.stubGlobal(
      "fetch",
      async () =>
        new Response(JSON.stringify({ error: "nope" }), { status: 400 }),
    );
    form();
    fireEvent.click(screen.getByRole("radio", { name: "Other" }));
    fireEvent.change(screen.getByLabelText("What happened"), {
      target: { value: "Odd" },
    });
    submit();
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("nope");
  });
});

describe("the form, after it is sent", () => {
  it("moves focus to the success message", async () => {
    vi.stubGlobal(
      "fetch",
      async () =>
        new Response(
          JSON.stringify({ report: rep({ id: "rp_n" }), outcome: "opened" }),
        ),
    );
    render(
      <ReportForm target="builder" targetName="builder" onClose={() => {}} />,
    );
    fireEvent.click(screen.getByRole("radio", { name: "Other" }));
    fireEvent.change(screen.getByLabelText("What happened"), {
      target: { value: "Odd" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Send report" }));
    const status = await screen.findByRole("status");
    // The focus moves in an effect, which may run after the message shows.
    await waitFor(() => expect(document.activeElement).toBe(status));
  });
});

describe("an agent's drawer", () => {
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
  const none = { since: null, bucket: "week", scorecards: [], errors: [] };
  const serve = (reports: EvalReportView[], card: unknown) =>
    vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
      if (init?.method === "POST") {
        const added = rep({ id: "rp_sent", what: "Sent from the drawer" });
        reports.push(added);
        return new Response(
          JSON.stringify({ report: added, outcome: "opened" }),
        );
      }
      return String(url).startsWith("/api/evals/reports")
        ? new Response(JSON.stringify({ reports }))
        : new Response(JSON.stringify(card));
    });

  it("shows the reports card after a report is sent from it", async () => {
    serve([], scorecard("builder"));
    render(<AgentEvals target="builder" name="Builder" />);
    fireEvent.click(
      await screen.findByRole("button", { name: "Report behaviour" }),
    );
    fireEvent.click(screen.getByRole("radio", { name: "Other" }));
    fireEvent.change(screen.getByLabelText("What happened"), {
      target: { value: "Sent from the drawer" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Send report" }));
    await screen.findByRole("status");
    await waitFor(() =>
      expect(screen.getByLabelText("Behaviour reports")).toBeTruthy(),
    );
    expect(screen.getByText("Sent from the drawer")).toBeTruthy();
  });

  it("shows the button and the reports without a scorecard", async () => {
    serve([rep({ id: "rp_1", target: "feedback" })], none);
    render(<AgentEvals target="feedback" name="Feedback" />);
    expect(
      await screen.findByRole("button", { name: "Report behaviour" }),
    ).toBeTruthy();
    expect(await screen.findByLabelText("Behaviour reports")).toBeTruthy();
    expect(screen.getByText("No scorecard for Feedback.")).toBeTruthy();
  });

  it("opens the form without a scorecard", async () => {
    serve([], none);
    render(<AgentEvals target="feedback" name="Feedback" />);
    fireEvent.click(
      await screen.findByRole("button", { name: "Report behaviour" }),
    );
    expect(screen.getByText("About Feedback")).toBeTruthy();
  });
});
