// What the rules say of the tool `channel`, over the real gate.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { prolog } from "../prolog.ts";
import { fsProject } from "../support/agents.ts";

const root = mkdtempSync(join(tmpdir(), "channel-gate-"));
const agentsDir = join(root, "agents");
const teamsDir = join(root, "teams");
afterAll(() => rmSync(root, { recursive: true, force: true }));

const write = (dir: string, file: string, text: string) => {
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, file), text);
};
const agent = (id: string, rules?: string) => {
  write(
    join(agentsDir, id),
    "agent.md",
    `---\nmodel: m\n---\nYou are ${id}.\n`,
  );
  if (rules) write(join(agentsDir, id, "rules"), "own.pl", `${rules}\n`);
};
agent("free");
agent("muted", "uses(no_channel).");
agent("listener", "uses(no_channel_posts).");
agent("member");
write(
  join(teamsDir, "quiet"),
  "team.md",
  "---\nname: Quiet\ndescription: Reads only.\nlead: member\n---\nBrief.\n",
);
write(join(teamsDir, "quiet", "rules"), "own.pl", "uses(no_channel_posts).\n");

const { gate } = prolog(agentsDir, { teamsDir });
const { agents } = fsProject(agentsDir);

const OPS = ["post", "reply", "read", "thread"] as const;

const decide = (
  id: string,
  op: (typeof OPS)[number],
  { tainted = false, owned = true } = {},
) =>
  gate.decide({
    agent: id,
    spec: agents.find(id as never) ?? undefined,
    action: {
      kind: "channel",
      op,
      ...(owned && { owner: "t1", ownerAgent: "free" }),
      tainted,
    },
    thread: { id: "task:t1", hops: 0, turns: 0, tainted },
  } as never);

const allowed = { decision: "allow", rule: "channel/2" };
const denied = (rule: string) => ({
  decision: "deny",
  rule: expect.stringContaining(rule),
});

describe("the gate on channel", () => {
  it("allows every op to an agent with no rules, by channel/2", async () => {
    for (const op of OPS) {
      expect(await decide("free", op), op).toEqual(allowed);
      expect(await decide("free", op, { tainted: true }), op).toEqual(allowed);
      expect(await decide("free", op, { owned: false }), op).toEqual(allowed);
    }
  });

  it("denies every op to an agent that uses no_channel", async () => {
    for (const op of OPS) {
      expect(await decide("muted", op), op).toEqual(denied("no_channel"));
    }
  });

  it("denies only post and reply to an agent that uses no_channel_posts", async () => {
    for (const op of ["post", "reply"] as const) {
      expect(await decide("listener", op), op).toEqual(
        denied("no_channel_posts"),
      );
    }
    for (const op of ["read", "thread"] as const) {
      expect(await decide("listener", op), op).toEqual(allowed);
    }
  });

  it("restricts a member of a team that uses no_channel_posts", async () => {
    expect(agents.find("member" as never)?.team).toBe("quiet");
    for (const op of ["post", "reply"] as const) {
      expect(await decide("member", op), op).toEqual(
        denied("no_channel_posts"),
      );
    }
    for (const op of ["read", "thread"] as const) {
      expect(await decide("member", op), op).toEqual(allowed);
    }
  });
});
