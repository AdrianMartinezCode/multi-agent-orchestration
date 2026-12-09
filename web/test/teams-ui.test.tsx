// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ChatItem } from "../src/chat.ts";
import { AgentRoster } from "../src/components/AgentRoster.tsx";
import { Bubble } from "../src/components/Bubble.tsx";
import { PostForm } from "../src/components/PostForm.tsx";
import { TeamChip } from "../src/components/TaskTree.tsx";
import { Transcript } from "../src/components/Transcript.tsx";
import { initialState, type UiState } from "../src/model.ts";
import type { AgentCard, StoredMessage, TeamView } from "../src/wire.ts";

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
  description: "Builds things",
  lead: "lead",
  members: ["lead", "scout"],
};

const withTeams: UiState = {
  ...initialState,
  teams: [dev],
  agents: [
    card("scout"),
    card("ops"),
    card("lead"),
    card("busted", { error: "x" }),
  ],
};

describe("AgentRoster with teams", () => {
  it("groups by team with the lead first and badged, and No team last", () => {
    render(<AgentRoster state={withTeams} onDetails={() => {}} />);
    const headings = screen.getAllByRole("heading", { level: 3 });
    expect(headings.map((h) => h.textContent)).toEqual([
      "Software development team:dev",
      "No team",
    ]);
    const teamList = screen.getByRole("list", { name: /Software development/ });
    const rows = within(teamList).getAllByRole("button");
    expect(rows.map((r) => r.querySelector(".name")?.textContent)).toEqual([
      "lead",
      "scout",
    ]);
    expect(
      within(rows[0] as HTMLElement).getByText("lead", { selector: ".badge" }),
    ).toBeTruthy();
    expect(
      within(rows[1] as HTMLElement).queryByText("lead", {
        selector: ".badge",
      }),
    ).toBeNull();
    const rest = within(screen.getByRole("list", { name: "No team" }));
    expect(rest.getAllByRole("button")).toHaveLength(2);
  });

  it("shows no group headings when there are no teams", () => {
    render(
      <AgentRoster state={{ ...withTeams, teams: [] }} onDetails={() => {}} />,
    );
    expect(screen.queryAllByRole("heading", { level: 3 })).toHaveLength(0);
    expect(screen.getAllByRole("button")).toHaveLength(4);
  });
});

describe("Bubble addressed to a team", () => {
  const props = {
    from: "human",
    to: "lead",
    at: "2026-12-01T10:00:00.000Z",
    body: "hi",
  };

  it("says it was sent to the team via its lead", () => {
    render(<Bubble {...props} team="Software development" />);
    expect(screen.getByText("to Software development via lead")).toBeTruthy();
  });

  it("is unchanged without a team", () => {
    render(<Bubble {...props} />);
    expect(screen.getByText("to lead")).toBeTruthy();
  });
});

describe("Transcript link rows to a team", () => {
  const link = (team?: string): ChatItem => {
    const message: StoredMessage = {
      id: "m1",
      thread: "t1",
      from: "planner",
      to: "lead",
      kind: "tell",
      body: "please build it",
      hops: 0,
      createdAt: "2026-12-01T10:00:00.000Z",
      status: "done",
      attempts: 1,
      ...(team && { team }),
    };
    return {
      key: 0,
      kind: "link",
      row: { type: "message", at: message.createdAt, message },
      pair: { a: "planner", b: "lead" },
    };
  };
  const show = (item: ChatItem) =>
    render(
      <Transcript
        state={{ ...withTeams, selected: "t1" }}
        items={[item]}
        onOpen={() => {}}
      />,
    );

  it("names the team and the lead it went through, also on the Open button", () => {
    const { container } = show(link("dev"));
    expect(container.querySelector(".hop-who")?.textContent).toBe(
      "planner → Software development via lead",
    );
    expect(
      screen.getByRole("button", {
        name: "Open planner ↔ Software development via lead",
      }),
    ).toBeTruthy();
  });

  it("is unchanged without a team", () => {
    const { container } = show(link());
    expect(container.querySelector(".hop-who")?.textContent).toBe(
      "planner → lead",
    );
    expect(
      screen.getByRole("button", { name: "Open planner ↔ lead" }),
    ).toBeTruthy();
  });
});

describe("TeamChip", () => {
  it("shows team:<id> with the team's name as its title, and nothing without a team", () => {
    const { container, rerender } = render(
      <TeamChip task={{ team: "dev" }} teams={[dev]} />,
    );
    const chip = screen.getByText("team:dev");
    expect(chip.getAttribute("title")).toBe("Sent to Software development");
    rerender(<TeamChip task={{}} teams={[dev]} />);
    expect(container.textContent).toBe("");
  });
});

describe("PostForm with teams", () => {
  const setup = () => {
    const onPost = vi.fn(async () => {});
    render(
      <PostForm
        state={withTeams}
        error=""
        pair={null}
        onPost={onPost}
        onError={() => {}}
      />,
    );
    return onPost;
  };

  it("offers teams in their own group, above the agents", () => {
    setup();
    const teams = screen.getByRole("group", { name: "Teams" });
    expect(
      within(teams).getByRole("option", {
        name: "Software development — team:dev (lead: lead)",
      }),
    ).toBeTruthy();
    expect(
      screen.getByRole("group", { name: "Software development" }),
    ).toBeTruthy();
    expect(screen.getByRole("group", { name: "No team" })).toBeTruthy();
    expect(screen.queryByRole("option", { name: "busted" })).toBeNull();
  });

  it("defaults to the first agent, not a team", () => {
    setup();
    const select = screen.getByLabelText(
      "Writing in main thread to",
    ) as HTMLSelectElement;
    expect(select.value).toBe("lead");
  });

  it("names the team in the composer and posts to team:dev", async () => {
    const onPost = setup();
    fireEvent.change(screen.getByLabelText("Writing in main thread to"), {
      target: { value: "team:dev" },
    });
    const box = screen.getByPlaceholderText("Message Software development…");
    fireEvent.change(box, { target: { value: "ship it" } });
    await act(async () => {
      fireEvent.keyDown(box, { key: "Enter" });
    });
    expect(onPost).toHaveBeenCalledWith("team:dev", "ship it");
  });
});
