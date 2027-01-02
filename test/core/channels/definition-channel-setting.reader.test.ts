import { describe, expect, it } from "vitest";
import type { AgentSpec } from "../../../src/core/agent/domain/model/agent-spec.ts";
import type { Team } from "../../../src/core/agent/domain/model/team.ts";
import { DefinitionChannelSettingReader } from "../../../src/features/channels/adapters/out/agent/definition-channel-setting.reader.ts";

type Agents = Record<string, { channel?: boolean }>;
type Teams = Record<string, { channel?: boolean } | undefined>;

const reader = (agents: Agents, teams: Teams = {}) =>
  new DefinitionChannelSettingReader(
    { execute: ({ id }) => (agents[id] as AgentSpec | undefined) ?? null },
    {
      execute: () => ({
        teams: Object.entries(teams).map(
          ([id, fields]) => ({ id, ...(fields && { fields }) }) as Team,
        ),
        errors: [],
      }),
    },
  );

describe("DefinitionChannelSettingReader", () => {
  it("says an agent with channel false takes no part", () => {
    const setting = reader({ a: { channel: false } });
    expect(setting.takesPart("a")).toBe(false);
  });

  it("says an agent takes part when channel is left out or true", () => {
    const setting = reader({ a: {}, b: { channel: true } });
    expect(setting.takesPart("a")).toBe(true);
    expect(setting.takesPart("b")).toBe(true);
  });

  it("says an unknown or broken agent takes part", () => {
    const setting = reader({});
    expect(setting.takesPart("ghost")).toBe(true);
  });

  it("says a team with channel false opens no channel", () => {
    const setting = reader({}, { t: { channel: false }, u: {} });
    expect(setting.opensChannel("t")).toBe(false);
    expect(setting.opensChannel("u")).toBe(true);
  });

  it("says a team with no fields or an unknown team opens one", () => {
    const setting = reader({}, { t: undefined });
    expect(setting.opensChannel("t")).toBe(true);
    expect(setting.opensChannel("ghost")).toBe(true);
  });

  it("reads the definitions again at each call", () => {
    const agents: Agents = { a: {} };
    const teams: Teams = { t: undefined };
    const setting = reader(agents, teams);
    expect(setting.takesPart("a")).toBe(true);
    expect(setting.opensChannel("t")).toBe(true);
    agents.a = { channel: false };
    teams.t = { channel: false };
    expect(setting.takesPart("a")).toBe(false);
    expect(setting.opensChannel("t")).toBe(false);
  });
});
