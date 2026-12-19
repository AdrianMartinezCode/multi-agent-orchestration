// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AgentBoard } from "../src/components/AgentBoard.tsx";
import { TeamDetails } from "../src/components/TeamDetails.tsx";
import { OpenRouteContext } from "../src/hooks/openRoute.ts";
import { initialState } from "../src/model.ts";
import { formatRoute, parseRoute } from "../src/route.ts";
import type { AgentCard, TeamView } from "../src/wire.ts";

afterEach(cleanup);

const card = (id: string, extra: Partial<AgentCard> = {}): AgentCard => ({
  id,
  state: "idle",
  pending: 0,
  queued: 0,
  ...extra,
});

const dev: TeamView = {
  id: "dev",
  name: "Software development",
  description: "Builds and checks changes.",
  lead: "lead",
  members: ["lead", "scout"],
  workflows: ["dev-change"],
};
const agents = [
  card("lead", { name: "Lead" }),
  card("scout", { name: "Scout" }),
];

describe("the team route", () => {
  it("reads and writes /teams/<id>?tab=", () => {
    const route = parseRoute("/teams/dev", "?tab=members");
    expect(route).toEqual({
      view: "teams",
      id: "dev",
      query: { tab: "members" },
    });
    expect(formatRoute(route)).toBe("/teams/dev?tab=members");
    expect(parseRoute("/teams/audio.dev")).toEqual({
      view: "teams",
      id: "audio.dev",
    });
  });
});

describe("the team heading on Agents", () => {
  it("is a link to the team's drawer", () => {
    const opened = vi.fn();
    render(
      <OpenRouteContext.Provider value={opened}>
        <AgentBoard
          state={{ ...initialState, teams: [dev], agents }}
          threads={[]}
          onDetails={() => {}}
          onThread={() => {}}
        />
      </OpenRouteContext.Provider>,
    );
    const link = screen.getByRole("link", { name: "Software development" });
    expect(link.getAttribute("href")).toBe("/teams/dev");
    fireEvent.click(link);
    expect(opened).toHaveBeenCalledWith({ view: "teams", id: "dev" });
  });
});

describe("TeamDetails", () => {
  const show = (tab?: string) =>
    render(
      <TeamDetails
        team={dev}
        agents={agents}
        states={{ lead: "running", scout: "idle" }}
        {...(tab && { tab })}
        onTab={() => {}}
        onOpenAgent={() => {}}
        onClose={() => {}}
      />,
    );

  it("has tabs Overview and Members in the head", () => {
    show();
    const dialog = screen.getByRole("dialog", { name: "Team dev" });
    expect(
      [...dialog.querySelectorAll(".drawer-head [role=tab]")].map(
        (t) => t.firstChild?.textContent,
      ),
    ).toEqual(["Overview", "Members", "Evals"]);
  });

  it("shows the description, the lead and the workflows on Overview", () => {
    show();
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByText("Builds and checks changes.")).toBeTruthy();
    expect(within(dialog).getByText(/lead: Lead/)).toBeTruthy();
    expect(within(dialog).getByText("Workflow: dev-change")).toBeTruthy();
  });

  it("lists the members with their status on Members", () => {
    show("members");
    const list = screen.getByRole("list", { name: "Members" });
    const rows = within(list).getAllByRole("listitem");
    expect(rows).toHaveLength(2);
    expect(rows[0]?.textContent).toContain("Lead");
    expect(rows[0]?.textContent).toContain("lead");
    expect(rows[1]?.textContent).toContain("Scout");
  });

  it("opens a member's own drawer from its row", () => {
    const open = vi.fn();
    render(
      <TeamDetails
        team={dev}
        agents={agents}
        states={{}}
        tab="members"
        onTab={() => {}}
        onOpenAgent={open}
        onClose={() => {}}
      />,
    );
    fireEvent.click(screen.getByRole("link", { name: /Scout/ }));
    expect(open).toHaveBeenCalledWith("scout");
  });
});
