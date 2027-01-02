// `pnpm cli skills`: the human's view of the skill store
// (docs/plan/skill-store/s1-store.md, "CLI"). It opens the database itself, and
// only `sync` reads the seed folders.

import { UsageError } from "../../../../../adapters/in/cli/usage-error.ts";
import type { CliCommand } from "../../../../adapter-types.ts";
import { exportSkillCommand } from "./export-skill.cli.ts";
import { listSkillsCommand } from "./list-skills.cli.ts";
import {
  archiveSkillCommand,
  decideSkillCommand,
  tagSkillCommand,
} from "./manage-skill.cli.ts";
import { showSkillCommand, skillVersionsCommand } from "./show-skill.cli.ts";
import { syncSkillsCommand } from "./sync-skills.cli.ts";
import { addSkillCommand, changeSkillCommand } from "./write-skill.cli.ts";

const skills: CliCommand = {
  name: "skills",
  usage: [
    "skills list [--scope <s>] [--tag <t>] [--agent <id>] [--drafts] [--all] [--json]",
    "skills show <ref> [--file <path>] [--json]  one skill: a version and its SKILL.md, or one file",
    "skills versions <ref> [--json]",
    "skills add <folder> [--scope <s>] [--tags a,b] [--draft]  a new skill, named by its SKILL.md",
    "skills change <name> <folder> --why <text> [--base <n>] [--scope <s>] [--draft]  its next version",
    "skills publish|reject <name>@<n>       publish an older one to roll back",
    "skills archive|restore <name>",
    "skills tag <name> <tags>",
    "skills export [<name>] --to <dir> [--force]  published global skills as folders",
    "skills sync                            bring the seed skills into the store",
  ].join("\n  "),
  run(ctx, rest) {
    const [sub, ...args] = rest;
    switch (sub) {
      case "list":
        return listSkillsCommand(ctx, args);
      case "show":
        return showSkillCommand(ctx, args);
      case "versions":
        return skillVersionsCommand(ctx, args);
      case "add":
        return addSkillCommand(ctx, args);
      case "change":
        return changeSkillCommand(ctx, args);
      case "publish":
        return decideSkillCommand(ctx, args, "published");
      case "reject":
        return decideSkillCommand(ctx, args, "rejected");
      case "archive":
        return archiveSkillCommand(ctx, args, true);
      case "restore":
        return archiveSkillCommand(ctx, args, false);
      case "tag":
        return tagSkillCommand(ctx, args);
      case "export":
        return exportSkillCommand(ctx, args);
      case "sync":
        return syncSkillsCommand(ctx, args);
      default:
        throw new UsageError(
          "skills needs: list | show | versions | add | change | publish | reject | archive | restore | tag | export | sync",
        );
    }
  },
};

export const SKILLS_CLI: CliCommand[] = [skills];
