// The read routes of skills (docs/plan/skill-store/s1-store.md, "Read
// routes"). Writes come in S4.
import type { Hono } from "hono";
import { wrongShape } from "../../../../../adapters/in/http/error.mapper.ts";
import type {
  SkillDetailResponse,
  SkillListResponse,
  SkillRow,
  SkillVersionResponse,
} from "../../../../../contract/skills.ts";
import type { FeatureDeps } from "../../../../feature-deps.ts";
import type { Skill } from "../../../domain/model/skill.ts";
import { isSkillScope } from "../../../domain/model/skill-scope.ts";
import { SKILL_TAGS, type SkillTag } from "../../../domain/model/skill-tag.ts";
import { GetSkillQuery } from "../../../queries/get-skill/get-skill.query.ts";
import { ListSkillsQuery } from "../../../queries/list-skills/list-skills.query.ts";

type Query = (name: string) => string | undefined;

const bad = (field: string, must: string) =>
  wrongShape(`${field} ${must}`, field);

function flagOf(query: Query, name: string): boolean {
  const raw = query(name);
  if (raw === undefined || raw === "false") return false;
  if (raw === "true") return true;
  throw bad(name, "is `true` or `false`");
}

function filterOf(query: Query): ListSkillsQuery["filter"] {
  const scope = query("scope");
  if (scope !== undefined && !isSkillScope(scope)) {
    throw bad("scope", "is global, plugin:<id> or project:<id>");
  }
  const tag = query("tag") as SkillTag | undefined;
  if (tag !== undefined && !SKILL_TAGS.includes(tag)) {
    throw bad("tag", `is one of: ${SKILL_TAGS.join(", ")}`);
  }
  const agent = query("agent");
  if (agent === "") throw bad("agent", "is the id of an agent");
  return {
    ...(scope !== undefined && { scope }),
    ...(tag !== undefined && { tag }),
    ...(agent !== undefined && { agent }),
    drafts: flagOf(query, "drafts"),
    all: flagOf(query, "all"),
  };
}

function versionOf(raw: string): number {
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 1) {
    throw bad("version", "must be a positive integer");
  }
  return n;
}

// The store's own marks (`rev`, `seedHash`) stay inside.
const rowOf = (skill: Skill): SkillRow => ({
  id: skill.id,
  name: skill.name,
  scope: skill.scope,
  tags: skill.tags,
  status: skill.status,
  latestVersion: skill.latestVersion,
  publishedVersion: skill.publishedVersion,
});

export function skillRoutes(
  app: Hono,
  deps: Pick<FeatureDeps, "features">,
): void {
  app.get("/api/skills", (c) => {
    const found = deps.features.skills.list.execute(
      new ListSkillsQuery(filterOf((name) => c.req.query(name))),
    );
    const skills = found.map((s) => ({
      ...rowOf(s.skill),
      description: s.description,
      drafts: s.drafts,
      used_by: s.usedBy,
      changed: s.changed,
    }));
    return c.json({ skills } satisfies SkillListResponse);
  });

  app.get("/api/skills/:id", (c) => {
    const found = deps.features.skills.get.execute(
      new GetSkillQuery(c.req.param("id")),
    );
    return c.json({
      skill: rowOf(found.skill),
      versions: found.versions.map(({ skillId: _, ...version }) => version),
      drafts: found.drafts,
      decisions: found.decisions.map(({ skillId: _, ...decision }) => decision),
      used_by: found.usedBy,
    } satisfies SkillDetailResponse);
  });

  app.get("/api/skills/:id/versions/:version", (c) => {
    const found = deps.features.skills.get.execute(
      new GetSkillQuery(c.req.param("id"), versionOf(c.req.param("version"))),
    );
    const { skillId: _, ...version } = found.version;
    return c.json({
      skill: rowOf(found.skill),
      version,
    } satisfies SkillVersionResponse);
  });
}
