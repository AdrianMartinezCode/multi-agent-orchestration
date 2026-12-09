import { describe, expect, it } from "vitest";
import { initialState, type UiState } from "../src/model.ts";
import {
  pickTarget,
  recipientOptions,
  rosterGroups,
  targetName,
  teamLabel,
} from "../src/teams.ts";
import { lastRecipient } from "../src/thread.ts";
import type { AgentCard, StoredMessage, TeamView } from "../src/wire.ts";

const teams: TeamView[] = [
  {
    id: "dev",
    name: "Software development",
    description: "Builds things",
    lead: "lead",
    members: ["lead", "scout", "architect"],
    workflows: [],
  },
  {
    id: "ml",
    name: "Machine learning",
    description: "Trains models",
    lead: "ml-planner",
    members: ["ml-planner"],
    workflows: [],
  },
];

const card = (id: string, extra: Partial<AgentCard> = {}): AgentCard => ({
  id,
  state: "idle",
  pending: 0,
  queued: 0,
  ...extra,
});

const agents = [
  "architect",
  "ops",
  "lead",
  "scout",
  "ml-planner",
  "researcher",
].map((id) => card(id));

const ids = (list: AgentCard[]) => list.map((a) => a.id);

describe("rosterGroups", () => {
  it("groups by team in team order, lead first, then the rest", () => {
    const groups = rosterGroups(agents, teams);
    expect(groups.map((g) => g.team?.id)).toEqual(["dev", "ml", undefined]);
    expect(groups.map((g) => ids(g.agents))).toEqual([
      ["lead", "scout", "architect"],
      ["ml-planner"],
      ["ops", "researcher"],
    ]);
  });

  it("puts agents of an unknown team and broken agents with no team", () => {
    const odd = [
      card("lead"),
      card("stray", { team: "gone", teamRole: "member" }),
      card("busted", { error: "bad agent.md" }),
    ];
    const groups = rosterGroups(odd, teams);
    expect(groups).toHaveLength(2);
    expect(ids(groups[1]?.agents ?? [])).toEqual(["stray", "busted"]);
  });

  describe("with keepBroken", () => {
    const withBroken = [
      card("ops"),
      card("busted", { error: "bad agent.md" }),
      card("scout"),
      card("lead"),
      card("ml-planner"),
    ];
    const devTeam: TeamView = {
      ...(teams[0] as TeamView),
      members: ["lead", "busted", "scout"],
    };
    const both = [devTeam, teams[1] as TeamView];

    it("keeps a broken agent in its team's group, in members order", () => {
      const groups = rosterGroups(withBroken, both, { keepBroken: true });
      expect(groups.map((g) => g.team?.id)).toEqual(["dev", "ml", undefined]);
      expect(groups.map((g) => ids(g.agents))).toEqual([
        ["lead", "busted", "scout"],
        ["ml-planner"],
        ["ops"],
      ]);
    });

    it("keeps the broken agent's error on its card", () => {
      const groups = rosterGroups(withBroken, both, { keepBroken: true });
      expect(groups[0]?.agents[1]?.error).toBe("bad agent.md");
    });

    it("sends a broken agent to the no-team group by default and with keepBroken false", () => {
      for (const groups of [
        rosterGroups(withBroken, both),
        rosterGroups(withBroken, both, { keepBroken: false }),
      ]) {
        expect(groups.map((g) => ids(g.agents))).toEqual([
          ["lead", "scout"],
          ["ml-planner"],
          ["ops", "busted"],
        ]);
      }
    });

    it("keeps a team whose only member is broken, and drops it by default", () => {
      const only = [card("ml-planner", { error: "x" }), card("ops")];
      const kept = rosterGroups(only, teams, { keepBroken: true });
      expect(kept.map((g) => g.team?.id)).toEqual(["ml", undefined]);
      const dropped = rosterGroups(only, teams);
      expect(dropped.map((g) => g.team?.id)).toEqual([undefined]);
    });
  });

  it("makes one no-team group when there are no teams, and none when empty", () => {
    const groups = rosterGroups(agents, []);
    expect(groups).toHaveLength(1);
    expect(groups[0]?.team).toBeUndefined();
    expect(ids(groups[0]?.agents ?? [])).toEqual(ids(agents));
    expect(rosterGroups([], teams)).toEqual([]);
  });
});

describe("recipientOptions", () => {
  it("offers each team, then agents grouped like the roster without broken ones", () => {
    const withBroken = [...agents, card("busted", { error: "x" })];
    const options = recipientOptions(withBroken, teams);
    expect(options.teams[0]).toEqual({
      value: "team:dev",
      label: "Software development — team:dev (lead: lead)",
    });
    expect(options.groups.map((g) => g.label)).toEqual([
      "Software development",
      "Machine learning",
      "No team",
    ]);
    expect(options.groups[0]?.options.map((o) => o.value)).toEqual([
      "lead",
      "scout",
      "architect",
    ]);
    const all = options.groups.flatMap((g) => g.options.map((o) => o.value));
    expect(all).not.toContain("busted");
  });

  it("labels a team with its name, address and lead", () => {
    expect(teamLabel(teams[1] as TeamView)).toBe(
      "Machine learning — team:ml (lead: ml-planner)",
    );
  });
});

describe("pickTarget", () => {
  const options = recipientOptions(agents, teams);

  it("keeps the human's choice, even a team", () => {
    expect(pickTarget("team:dev", undefined, options)).toBe("team:dev");
  });

  it("falls back to the last recipient, even a team", () => {
    expect(pickTarget("", "team:dev", options)).toBe("team:dev");
  });

  it("ends on the first agent, never a team", () => {
    expect(pickTarget("nobody", undefined, options)).toBe("lead");
    expect(pickTarget("", "team:gone", options)).toBe("lead");
  });

  it("is empty with no agents", () => {
    expect(pickTarget("", undefined, recipientOptions([], []))).toBe("");
  });
});

describe("targetName", () => {
  it("names a team, and leaves an agent or an unknown team as it is", () => {
    expect(targetName("team:dev", teams)).toBe("Software development");
    expect(targetName("scout", teams)).toBe("scout");
    expect(targetName("team:nope", teams)).toBe("team:nope");
  });
});

describe("lastRecipient with teams", () => {
  const msg = (extra: Partial<StoredMessage>): StoredMessage => ({
    id: "m1",
    thread: "t1",
    from: "human",
    to: "lead",
    kind: "tell",
    body: "hi",
    hops: 0,
    createdAt: "2026-12-01T10:00:00.000Z",
    status: "done",
    attempts: 1,
    ...extra,
  });
  const stateWith = (message: StoredMessage): UiState => ({
    ...initialState,
    rows: [{ type: "message", at: message.createdAt, message }],
  });

  it("returns team:<id> when the human's last message carried a team", () => {
    expect(lastRecipient(stateWith(msg({ team: "dev" })), "t1")).toBe(
      "team:dev",
    );
  });

  it("returns the agent otherwise", () => {
    expect(lastRecipient(stateWith(msg({})), "t1")).toBe("lead");
  });
});
