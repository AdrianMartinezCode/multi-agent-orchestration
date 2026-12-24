// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { EvalsView } from "../src/components/EvalsView.tsx";
import { FailureBars } from "../src/components/evals/FailureBars.tsx";
import {
  type EvalFindings,
  findingsSource,
  topFailures,
} from "../src/evals.ts";
import type { Route } from "../src/route.ts";
import type { TeamView } from "../src/wire.ts";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const dev: TeamView = {
  id: "dev",
  name: "Software development",
  description: "",
  lead: "builder",
  members: ["builder"],
  workflows: [],
};

const findings: EvalFindings = {
  labelled: 46,
  agents: 11,
  failures: [
    { label: "skipped-test", count: 3 },
    { label: "wrong-file", count: 9 },
    { label: "no-source", count: 5 },
    { label: "scope-creep", count: 2 },
    { label: "hallucinated-api", count: 7 },
    { label: "slow", count: 1 },
  ],
  reports: [
    {
      id: "rep_old",
      kind: "audit",
      title: "Audit of the judges",
      at: "2026-12-10T09:00:00.000Z",
      author: "eval-auditor",
      markdown: "# Judges\n\nThe auditor found **two** drifting rubrics.",
    },
    {
      id: "rep_new",
      kind: "review",
      title: "Review of 14 Dec",
      at: "2026-12-14T09:00:00.000Z",
      author: "eval-lead",
      markdown: "Builder improved on `checks-pass`.",
    },
  ],
  proposals: [
    {
      id: "p1",
      title: "Ask builder to run the tests before it finishes",
      outcome: "waiting for you",
      evidence: "run r_77aa",
      change: "builder/SOUL.md",
    },
    {
      id: "p2",
      title: "Shorter delegation briefs",
      outcome: "confirmed",
      evidence: "run r_41b0",
    },
    {
      id: "p3",
      title: "Drop the retry rule",
      outcome: "refuted",
      evidence: "run r_30aa",
    },
    {
      id: "p4",
      title: "Name the case folder",
      outcome: "proposed",
      evidence: "review of 14 Dec",
    },
  ],
};

const open = (
  sub: string | null,
  onRoute: (r: Route) => void = () => {},
  data: EvalFindings | null = findings,
) => {
  if (data) vi.spyOn(findingsSource, "load").mockResolvedValue(data);
  vi.stubGlobal(
    "fetch",
    async () =>
      new Response(
        JSON.stringify({
          since: null,
          bucket: "week",
          scorecards: [],
          errors: [],
        }),
      ),
  );
  return render(
    <EvalsView
      sub={sub}
      detail={null}
      query={undefined}
      teams={[dev]}
      names={{}}
      onRoute={onRoute}
    />,
  );
};

describe("topFailures", () => {
  it("sorts by count and keeps the top 5", () => {
    expect(topFailures(findings.failures).map((f) => f.label)).toEqual([
      "wrong-file",
      "hallucinated-api",
      "no-source",
      "skipped-test",
      "scope-creep",
    ]);
  });
});

describe("FailureBars", () => {
  it("prints the count of every bar", () => {
    const { container } = render(<FailureBars failures={findings.failures} />);
    const rows = [...container.querySelectorAll("ul.ev-labels li")];
    expect(rows).toHaveLength(5);
    expect(rows[0]?.textContent).toContain("wrong-file");
    expect(rows[0]?.textContent).toContain("9");
    expect(rows[0]?.querySelector(".ev-bar-fill")).toBeTruthy();
  });
});

describe("the Reports tab", () => {
  it("shows empty states while nothing writes reports", async () => {
    open("reports", () => {}, null);
    expect(await screen.findByText("No reviews yet.")).toBeTruthy();
    expect(screen.getByText("No proposals yet.")).toBeTruthy();
  });

  it("lists reports newest first with date and author, and opens one as markdown", async () => {
    const { container } = open("reports");
    await screen.findByText("Review of 14 Dec");
    const rows = [...container.querySelectorAll("ul.ev-reports > li")];
    expect(
      rows.map((r) => r.querySelector(".ev-report-title")?.textContent),
    ).toEqual(["Review of 14 Dec", "Audit of the judges"]);
    expect(rows[0]?.textContent).toContain("eval-lead");
    fireEvent.click(
      within(rows[1] as HTMLElement).getByRole("button", {
        name: /Audit of the judges/,
      }),
    );
    expect(container.querySelector(".ev-report-body strong")?.textContent).toBe(
      "two",
    );
    expect(
      within(rows[1] as HTMLElement)
        .getByRole("button", { name: /Audit of the judges/ })
        .getAttribute("aria-expanded"),
    ).toBe("true");
  });

  it("gives each proposal an outcome chip and its evidence line (check 9)", async () => {
    const { container } = open("reports");
    await screen.findByText("Shorter delegation briefs");
    const prop = (title: string) =>
      [...container.querySelectorAll("ul.ev-prop > li")].find((l) =>
        l.textContent?.includes(title),
      ) as HTMLElement;
    expect(
      prop("Shorter delegation").querySelector(".ev-chip.ok")?.textContent,
    ).toBe("confirmed");
    expect(
      prop("Drop the retry").querySelector(".ev-chip.bad")?.textContent,
    ).toBe("refuted");
    const waiting = prop("run the tests");
    expect(waiting.querySelector(".ev-chip.accent")?.textContent).toBe(
      "waiting for you",
    );
    expect(waiting.textContent).toContain("run r_77aa");
    expect(waiting.textContent).toContain("builder/SOUL.md");
    expect(prop("Name the case").querySelector(".ev-chip")?.textContent).toBe(
      "proposed",
    );
  });
});

describe("the Overview's review and failure cards", () => {
  it("shows the latest review, the tally and a button when proposals wait", async () => {
    const calls: Route[] = [];
    const { container } = open("", (r) => calls.push(r));
    const card = await screen.findByRole("region", { name: "Latest review" });
    await within(card).findByText("Review of 14 Dec ›");
    expect(card.textContent).toContain("1 waiting for you");
    fireEvent.click(
      within(card).getByRole("button", { name: "Review proposals (1)" }),
    );
    expect(calls.at(-1)).toEqual({ view: "evals", id: "reports" });
    const taxonomy = screen.getByRole("region", { name: "Failure taxonomy" });
    expect(taxonomy.textContent).toContain(
      "From 46 labelled tasks across 11 agents.",
    );
    expect(taxonomy.querySelectorAll("ul.ev-labels li")).toHaveLength(5);
    expect(container.textContent).not.toContain("No review yet");
  });

  it("keeps the empty states with no findings", async () => {
    open("", () => {}, null);
    const card = await screen.findByRole("region", { name: "Latest review" });
    expect(card.textContent).toContain("No review yet");
    expect(within(card).queryByRole("button")).toBeNull();
    expect(
      screen.getByRole("region", { name: "Failure taxonomy" }).textContent,
    ).toContain("No labelled failures yet.");
  });
});
