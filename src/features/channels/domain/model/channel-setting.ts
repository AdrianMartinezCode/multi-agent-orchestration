// `channel:` of an `agent.md` or a `team.md` (rule 5 of "Which channels an
// instance is in"): true when left out. In an agent it says whether it reads
// and posts, in a team whether its lead's tasks open a channel.
import type { AgentSpec } from "../../../../core/agent/domain/model/agent-spec.ts";
import type { FieldSpec } from "../../../../core/agent/domain/model/field-spec.ts";

/** A spec with the key this feature sets. */
export type ChannelSpec = AgentSpec & { channel?: boolean };

/** The key in `agent.md`. */
export const CHANNEL_FIELD: FieldSpec = {
  key: "channel",
  type: "boolean",
  specKey: "channel",
  trueWhenUnset: true,
};

/** The same key in `team.md`. */
export const CHANNEL_TEAM_FIELD: FieldSpec = { ...CHANNEL_FIELD };
