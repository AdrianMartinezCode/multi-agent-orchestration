// The files `scaffold_plugin` and `plugins scaffold` produce (ADR 0154, decision
// 12). Pure: they are the template under `templates/plugin/.agentbus/` with its
// two placeholder names replaced, so the template is itself a valid plugin.
import {
  PLUGIN_ID,
  RESERVED_PLUGIN_IDS,
} from "../../../core/domain/plugin-manifest.ts";
import { PluginError } from "./plugin.ts";

/** A file as a path below `.agentbus/` (`/`-separated) and its text. */
export type TemplateFile = { path: string; content: string };

/** The plugin id the template carries; replaced by the requested id. */
export const TEMPLATE_PLUGIN = "my-project";
/** The agent folder the template carries; one copy per requested agent. */
export const TEMPLATE_AGENT = "assistant";
const TEAM_FILE = "teams/dev/team.md";

const AGENT_NAME = /^[a-z0-9-]{1,32}$/;

/** The id and agent names a request may use, or a refusal naming the problem. */
export function checkScaffoldRequest(req: { id: string; agents: string[] }) {
  if (!PLUGIN_ID.test(req.id)) {
    throw new PluginError(
      "bad_manifest",
      `id '${req.id}' must be 1 to 32 characters of a-z, 0-9 and -`,
    );
  }
  if ((RESERVED_PLUGIN_IDS as readonly string[]).includes(req.id)) {
    throw new PluginError("bad_manifest", `id '${req.id}' is reserved`);
  }
  for (const a of req.agents) {
    if (!AGENT_NAME.test(a)) {
      throw new PluginError(
        "bad_manifest",
        `agent name '${a}' must be 1 to 32 characters of a-z, 0-9 and -`,
      );
    }
  }
  if (new Set(req.agents).size !== req.agents.length) {
    throw new PluginError("bad_manifest", "agent names must be different");
  }
}

/**
 * The template with id `id` and one agent per name (the template's one agent
 * when none): the first leads the team, the rest are its members.
 */
export function scaffoldFiles(
  template: TemplateFile[],
  req: { id: string; agents: string[] },
): TemplateFile[] {
  checkScaffoldRequest(req);
  const names = req.agents.length > 0 ? req.agents : [TEMPLATE_AGENT];
  const [lead = TEMPLATE_AGENT, ...members] = names;
  const files: TemplateFile[] = [];
  for (const f of template) {
    const agentDir = `agents/${TEMPLATE_AGENT}/`;
    if (f.path.startsWith(agentDir)) {
      for (const name of names) {
        files.push({
          path: `agents/${name}/${f.path.slice(agentDir.length)}`,
          content: f.content.replaceAll(TEMPLATE_AGENT, name),
        });
      }
    } else if (f.path === TEAM_FILE) {
      files.push({
        path: f.path,
        content: f.content
          .replace(/^lead: .*$/m, `lead: ${lead}`)
          .replace(/^members: .*$/m, `members: [${members.join(", ")}]`),
      });
    } else {
      files.push({
        path: f.path,
        content: f.content.replaceAll(TEMPLATE_PLUGIN, req.id),
      });
    }
  }
  return files.sort((a, b) => a.path.localeCompare(b.path));
}
