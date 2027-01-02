// A skill: its identity, its published pointer and its status
// (docs/plan/skill-store/epics.md, "Published pointer and drafts"). Every change
// returns the skill with `rev` + 1 and what is to be stored with it. Nothing
// deletes a skill.

import { SkillConflictError } from "../errors/skill-conflict.error.ts";
import { SkillInUseError } from "../errors/skill-in-use.error.ts";
import { SkillNotFoundError } from "../errors/skill-not-found.error.ts";
import { SkillRefusedError } from "../errors/skill-refused.error.ts";
import { isSkillScope, type SkillScope } from "./skill-scope.ts";
import { SKILL_TAGS, type SkillTag } from "./skill-tag.ts";
import {
  isDraft,
  type SkillDecision,
  type SkillVersion,
} from "./skill-version.ts";

export type Skill = {
  readonly id: string;
  readonly name: string;
  readonly scope: SkillScope;
  readonly tags: readonly SkillTag[];
  readonly status: "active" | "archived";
  readonly latestVersion: number;
  readonly publishedVersion: number | null;
  /** The last seed text the store has seen. */
  readonly seedHash: string | null;
  /** +1 on each write, for conflicts. */
  readonly rev: number;
};

/** What the writer of a version gives; the skill numbers it. */
export type SkillContent = Pick<
  SkillVersion,
  "description" | "files" | "contentHash" | "by" | "why" | "tainted" | "at"
>;

export type NewSkill = Pick<Skill, "id" | "name"> & {
  readonly scope: string;
  readonly tags?: readonly string[];
  readonly seedHash?: string;
};

export type NextVersion = {
  /** The version the writer read. */
  readonly basedOn: number;
  readonly publish: boolean;
  /** Those of the skill so far. */
  readonly decisions: readonly SkillDecision[];
  /** Set when the content is the seed's. */
  readonly seedHash?: string;
};

export type SkillVerdict = Pick<
  SkillDecision,
  "version" | "kind" | "by" | "at"
>;

export type SkillVersionWrite = {
  readonly skill: Skill;
  readonly version: SkillVersion;
  /** Absent for a draft. */
  readonly decision?: SkillDecision;
};

export type SkillDecisionWrite = {
  readonly skill: Skill;
  readonly decision: SkillDecision;
};

function refuse(at: string, problem: string): never {
  throw new SkillRefusedError([{ at, problem }]);
}

/** Each tag once, in the order of `SKILL_TAGS`. */
function knownTags(tags: readonly string[]): readonly SkillTag[] {
  const unknown = tags.filter((t) => !SKILL_TAGS.some((k) => k === t));
  if (unknown.length) {
    refuse(
      "tags",
      `Unknown tag ${unknown.join(", ")}; use ${SKILL_TAGS.join(", ")}.`,
    );
  }
  return SKILL_TAGS.filter((k) => tags.includes(k));
}

const changed = (skill: Skill, change: Partial<Skill>): Skill => ({
  ...skill,
  ...change,
  rev: skill.rev + 1,
});

/** `verdict` as the next decision of the skill. */
function decisionOf(
  skillId: string,
  verdict: SkillVerdict,
  decisions: readonly SkillDecision[],
): SkillDecision {
  const seq = Math.max(0, ...decisions.map((d) => d.seq)) + 1;
  return { ...verdict, skillId, seq };
}

/** The latest version of `skill`, and its decision when published at once. */
function written(
  skill: Skill,
  content: SkillContent,
  basedOn: number | null,
  publish: boolean,
  decisions: readonly SkillDecision[],
): SkillVersionWrite {
  const { id: skillId, latestVersion } = skill;
  const version = { ...content, skillId, version: latestVersion, basedOn };
  if (!publish) return { skill, version };
  const { by, at } = content;
  const verdict = {
    version: latestVersion,
    kind: "published" as const,
    by,
    at,
  };
  return {
    skill,
    version,
    decision: decisionOf(skillId, verdict, decisions),
  };
}

export const Skill = {
  /** A new skill and its version 1, published or a draft. */
  create(
    fields: NewSkill,
    content: SkillContent,
    publish: boolean,
  ): SkillVersionWrite {
    const { id, name, scope, tags = [], seedHash = null } = fields;
    if (!isSkillScope(scope)) {
      refuse("scope", "Use global, plugin:<id> or project:<id>.");
    }
    const skill: Skill = {
      id,
      name,
      scope,
      tags: knownTags(tags),
      status: "active",
      latestVersion: 1,
      publishedVersion: publish ? 1 : null,
      seedHash,
      rev: 1,
    };
    return written(skill, content, null, publish, []);
  },

  /** The next version. The status stays, archived included. */
  nextVersion(
    skill: Skill,
    content: SkillContent,
    next: NextVersion,
  ): SkillVersionWrite {
    const { basedOn, publish, decisions, seedHash = skill.seedHash } = next;
    if (basedOn !== skill.latestVersion) {
      throw new SkillConflictError(skill.name, skill.latestVersion);
    }
    if (!content.why.trim()) refuse("why", "Say why the skill changes.");
    const latestVersion = skill.latestVersion + 1;
    const publishedVersion = publish ? latestVersion : skill.publishedVersion;
    const after = changed(skill, {
      latestVersion,
      publishedVersion,
      seedHash,
    });
    return written(after, content, basedOn, publish, decisions);
  },

  /**
   * Publishes any version that was not rejected (an older one is a rollback), or
   * rejects a draft.
   */
  decide(
    skill: Skill,
    verdict: SkillVerdict,
    decisions: readonly SkillDecision[],
  ): SkillDecisionWrite {
    const { version, kind } = verdict;
    const exists =
      Number.isInteger(version) &&
      version >= 1 &&
      version <= skill.latestVersion;
    if (!exists) {
      throw new SkillNotFoundError(
        `The skill \`${skill.name}\` has no version ${version}.`,
      );
    }
    if (kind === "rejected" && !isDraft(version, decisions)) {
      refuse("version", `Version ${version} is not a draft.`);
    }
    if (decisions.some((d) => d.version === version && d.kind === "rejected")) {
      refuse("version", `Version ${version} was rejected.`);
    }
    const publishedVersion =
      kind === "published" ? version : skill.publishedVersion;
    return {
      skill: changed(skill, { publishedVersion }),
      decision: decisionOf(skill.id, verdict, decisions),
    };
  },

  /** `users` are the agents that list the skill. */
  archive(skill: Skill, users: readonly string[]): Skill {
    if (users.length) throw new SkillInUseError(skill.name, users);
    return changed(skill, { status: "archived" });
  },

  restore(skill: Skill): Skill {
    return changed(skill, { status: "active" });
  },

  /** Replaces the tags. */
  tag(skill: Skill, tags: readonly string[]): Skill {
    return changed(skill, { tags: knownTags(tags) });
  },

  /** Records a seed text the store has seen, and nothing else. */
  seen(skill: Skill, seedHash: string): Skill {
    return changed(skill, { seedHash });
  },
};
