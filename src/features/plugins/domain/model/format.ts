// What a person (or a Claude session) needs to know to write a plugin by hand:
// the folder layout, the manifest, what the loader refuses and the limits on an
// outside agent's frontmatter (ADR 0154, decisions 1, 3, 7, 8, 9). The rule
// catalogue is data in `rules/lib/catalogue.json`, so the reader gives it to `formatWith`.
// Keep this beside the loaders' checks: `plugin-checks.ts` and
// `core/plugin/domain/model/plugin-manifest.ts`.

export type FormatSection = {
  layout: { path: string; what: string }[];
  manifest: {
    field: string;
    required: boolean;
    type: string;
    meaning: string;
  }[];
  loadErrors: string[];
  frontmatterLimits: string[];
};

/** What `plugin_format` and `plugins format --json` return. */
export type PluginFormat = FormatSection & {
  /** The rule catalogue: each rule a `rules:` entry may name, with its parameters and strengths. */
  rules: Record<string, unknown>;
};

/** How to write a plugin by hand: layout, manifest, load errors, limits and the rule catalogue. */
export const formatWith = (
  rules: Record<string, unknown>,
  coreOnlyKeys: readonly string[],
): PluginFormat => ({
  ...pluginFormat(coreOnlyKeys),
  rules,
});

/** `plugin_format` without the rule catalogue. `coreOnlyKeys` are the keys the loader refuses in a plugin. */
export const pluginFormat = (
  coreOnlyKeys: readonly string[],
): FormatSection => ({
  layout: [
    {
      path: ".agentbus/plugin.md",
      what: "The manifest: YAML frontmatter plus a description body. One plugin per repo.",
    },
    {
      path: ".agentbus/agents/<name>/agent.md",
      what: "An agent: frontmatter (model, runner, workspace, can_message, skills, ...) and its system prompt. Its id is <plugin>.<name>, such as audio.mixer. `channel: false` keeps it out of channels: it neither reads nor posts.",
    },
    {
      path: ".agentbus/agents/<name>/SOUL.md",
      what: "The agent's stance and voice. Every agent has one.",
    },
    {
      path: ".agentbus/agents/<name>/skills/, subagents/, knowledge/",
      what: "Optional: the agent's own skills, subagents and notes. No rules/*.pl.",
    },
    {
      path: ".agentbus/teams/<name>/team.md",
      what: "A team: a lead and members, all from this plugin. Its id is team:<plugin>.<name>. `channel: false` opens no channel for the team.",
    },
    {
      path: ".agentbus/workflows/<name>.json",
      what: "A workflow shape, as the workflow tool's `define` takes it: name (equal to <name>), title, description, when_to_use, not_for, start, nodes and edges. Its name is <plugin>.<name>. A node's agent, or a nested shape, may be written by its short name in this plugin. \"$owner\" is who runs it.",
    },
    {
      path: ".agentbus/workflows/<name>/",
      what: "The older form: a folder of markdown files with WORKFLOW.md. It is also read as a shape, one step for whoever runs it per file, a verification-loop as a loop; an adaptive one or one with sub-workflows gives none. Do not write a new one, and do not use one name for both forms.",
    },
    {
      path: ".agentbus/shared/skills/<name>/SKILL.md",
      what: "A skill shared by this plugin's agents, referenced as shared:<plugin>.<name>. A core skill is shared:<name> and a plugin never overrides it.",
    },
    {
      path: ".agentbus/shared/",
      what: "Code that an agent.ts imports. Pinned by the trust hash.",
    },
  ],
  manifest: [
    {
      field: "id",
      required: true,
      type: "string",
      meaning:
        "1 to 32 characters of a-z, 0-9 and -. Not core, agent, team, external, shared or plugin. Prefix of every id the plugin adds.",
    },
    {
      field: "name",
      required: true,
      type: "string",
      meaning: "A short title shown in lists.",
    },
    {
      field: "version",
      required: true,
      type: "string",
      meaning: "Your own version, such as 0.1.0.",
    },
    {
      field: "description",
      required: false,
      type: "string",
      meaning: "What the plugin is for; the body of the file when absent.",
    },
    {
      field: "contributes",
      required: false,
      type: "{ agents?, teams?, workflows? }: lists of folder names",
      meaning: "Which folders to load. Every folder found when absent.",
    },
    {
      field: "rules",
      required: false,
      type: "list of { <rule>: { strength?, ...parameters } }",
      meaning:
        "Rules from the catalogue below, applied to every agent of the plugin. They only tighten what an agent may do.",
    },
    {
      field: "workspaces",
      required: false,
      type: "list of folders relative to the repo",
      meaning:
        "Where the plugin's agents may work. The repo itself by default. Only the human widens it, from the CLI.",
    },
  ],
  loadErrors: [
    "A .pl file anywhere under .agentbus/: plugins carry no Prolog; use rules: from the catalogue.",
    `${coreOnlyKeys.slice(0, -1).join(", ")} or ${coreOnlyKeys.at(-1)} in a plugin agent: they are for core agents only.`,
    "A workspace or workspaces entry outside the manifest's workspaces.",
    "A team lead or member from another plugin or from core: a team stays inside its plugin.",
    "A skill reference to another plugin's shared skill.",
    "capabilities: [devserver]: an outside plugin may not start a dev server.",
    "runner: code, or any agent.ts, while the code is untrusted or changed since it was trusted: the agent is off until the human runs `pnpm cli plugins trust <id>`; its events.json is ignored then. The rest of the plugin keeps working. No agent tool can trust a plugin.",
    "An agent.ts (or a file it imports) that imports outside .agentbus/, a bare package, or uses a non-literal or dynamic import(): an error even when trusted. node:* built-ins are allowed.",
    "A rules: entry with an unknown rule, a parameter the catalogue does not declare or of the wrong type, or strength: invariant on an ask rule: every agent of the plugin is then denied everything until it is fixed.",
    "A reserved or duplicate plugin id.",
  ],
  frontmatterLimits: [
    "workspace and workspaces: inside the manifest's workspaces; default the repo.",
    `${coreOnlyKeys.join(", ")}: not allowed.`,
    "capabilities: devserver is not allowed.",
    "runner: code needs trusted code.",
    "A short name in can_message, team members or workflow steps means this plugin's agent first, then core's.",
    "skills: shared:<plugin>.<name> for the plugin's own shared skills, shared:<name> for core's.",
  ],
});
