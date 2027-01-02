// What /api/skills answers. Being built: the page does not read it yet.

export type SkillAuthorResponse = {
  kind: "seed" | "human" | "agent" | "external" | "plugin";
  id: string;
  task: string | null;
};

export type SkillRow = {
  id: string;
  name: string;
  scope: string;
  tags: readonly string[];
  status: "active" | "archived";
  latestVersion: number;
  publishedVersion: number | null;
};

export type SkillListRow = SkillRow & {
  /** That of the published version; null while nothing is published. */
  description: string | null;
  /** How many drafts wait. */
  drafts: number;
  /** Ids of the agents that list the skill. */
  used_by: readonly string[];
  /** Who wrote its latest version or made its latest decision, and when. */
  changed: { by: SkillAuthorResponse; at: string };
};

/** `GET /api/skills?scope=&tag=&agent=&drafts=&all=`. */
export type SkillListResponse = { skills: readonly SkillListRow[] };

type SkillVersionHead = {
  version: number;
  description: string;
  contentHash: string;
  basedOn: number | null;
  by: SkillAuthorResponse;
  why: string;
  tainted: boolean;
  at: string;
};

export type SkillDecisionRow = {
  seq: number;
  version: number;
  kind: "published" | "rejected";
  by: SkillAuthorResponse;
  at: string;
};

/** `GET /api/skills/:id`: no text of any file. */
export type SkillDetailResponse = {
  skill: SkillRow;
  versions: readonly (SkillVersionHead & {
    files: readonly { path: string; sha256: string; bytes: number }[];
  })[];
  /** The numbers of the versions with no decision. */
  drafts: readonly number[];
  decisions: readonly SkillDecisionRow[];
  used_by: readonly string[];
};

/** `GET /api/skills/:id/versions/:version`. */
export type SkillVersionResponse = {
  skill: SkillRow;
  version: SkillVersionHead & {
    files: readonly { path: string; text: string }[];
  };
};

/** A write that was refused, with every problem. */
export type SkillRefusalResponse = {
  error: string;
  problems: readonly {
    at: string;
    problem: string;
    level?: "error" | "warning";
  }[];
};

/** An archive refused because agents list the skill. */
export type SkillInUseResponse = { error: string; agents: readonly string[] };
