// `skills show` and `skills versions`.

import { table } from "../../../../../adapters/in/cli/table.ts";
import type { SkillDetail } from "../../../domain/model/skill-detail.ts";
import { GetSkillQuery } from "../../../queries/get-skill/get-skill.query.ts";
import { answer, args, type Ctx, textFlag } from "./format.cli.ts";

/** What became of a version: the published one, a draft, rejected or earlier. */
function state(detail: SkillDetail, version: number): string {
  if (version === detail.skill.publishedVersion) return "published";
  if (detail.drafts.includes(version)) return "draft";
  const last = detail.decisions.findLast((d) => d.version === version);
  return last?.kind === "rejected" ? "rejected" : "earlier";
}

function detailOf(ctx: Ctx, rest: string[], usage: string): SkillDetail {
  const [ref = ""] = args(rest, 1, usage);
  return ctx.features.skills.get.execute(new GetSkillQuery(ref));
}

function header(detail: SkillDetail): string[] {
  const { skill, version, usedBy } = detail;
  const { by } = version;
  return [
    `${skill.name}  (${skill.id})`,
    `scope: ${skill.scope}   status: ${skill.status}   tags: ${skill.tags.join(", ") || "none"}`,
    `version ${version.version} of ${skill.latestVersion}: ${state(detail, version.version)}, by ${by.kind} ${by.id} at ${version.at}`,
    `why: ${version.why}`,
    `used by: ${usedBy.join(", ") || "no agent"}`,
    `description: ${version.description}`,
    "files:",
    ...version.files.map(
      (f) => `  ${f.path}  (${Buffer.byteLength(f.text)} bytes)`,
    ),
  ];
}

export function showSkillCommand(ctx: Ctx, rest: string[]): void {
  const detail = detailOf(ctx, rest, "show needs <ref>");
  const { files } = detail.version;
  const path = textFlag(ctx, "file");
  if (path === undefined) {
    const main = files.find((f) => f.path === "SKILL.md");
    answer(ctx, detail, () => [
      ...header(detail),
      "",
      (main?.text ?? "").trimEnd(),
    ]);
    return;
  }
  const file = files.find((f) => f.path === path);
  if (!file) {
    throw new Error(
      `no file '${path}'; it has: ${files.map((f) => f.path).join(", ")}`,
    );
  }
  // The text as it is: `out` ends the line itself.
  answer(ctx, file, () => [file.text.replace(/\n$/, "")]);
}

export function skillVersionsCommand(ctx: Ctx, rest: string[]): void {
  const detail = detailOf(ctx, rest, "versions needs <ref>");
  const { skill, versions } = detail;
  const data = {
    skill,
    versions: versions.map((v) => ({ ...v, state: state(detail, v.version) })),
  };
  answer(ctx, data, () =>
    table(
      data.versions.map((v) => [
        `v${v.version}`,
        v.state,
        v.basedOn === null ? "" : `from v${v.basedOn}`,
        `${v.by.kind} ${v.by.id}`,
        v.at,
        v.why,
      ]),
    ),
  );
}
