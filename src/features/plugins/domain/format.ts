// What a person (or a Claude session) needs to know to write a plugin by hand:
// the folder layout, the manifest, what the loader refuses and the limits on an
// outside agent's frontmatter (ADR 0154, decisions 1, 3, 7, 8, 9). The rule
// catalogue is data in `rules/lib/catalogue.json`, so `app/format.ts` adds it.
// Keep this beside the loaders' checks: `plugin-checks.ts` and
// `core/domain/plugin-manifest.ts`.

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

/** `plugin_format` without the rule catalogue. */
export const PLUGIN_FORMAT: FormatSection = {
  layout: [
    {
      path: ".agentbus/plugin.md",
      what: "The manifest: YAML frontmatter plus a description body. One plugin per repo.",
    },
    {
      path: ".agentbus/agents/<name>/agent.md",
      what: "An agent: frontmatter (model, runner, workspace, can_message, skills, ...) and its system prompt. Its id is <plugin>.<name>, such as audio.mixer.",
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
      what: "A team: a lead and members, all from this plugin. Its id is team:<plugin>.<name>.",
    },
    {
      path: ".agentbus/workflows/<name>/",
      what: "A workflow folder in the same format as this server's own. Its id is <plugin>.<name>.",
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
    "manages_tasks, handles_feedback, claude_memory or manages_plugins in a plugin agent: they are for core agents only.",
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
    "manages_tasks, handles_feedback, claude_memory, manages_plugins: not allowed.",
    "capabilities: devserver is not allowed.",
    "runner: code needs trusted code.",
    "A short name in can_message, team members or workflow steps means this plugin's agent first, then core's.",
    "skills: shared:<plugin>.<name> for the plugin's own shared skills, shared:<name> for core's.",
  ],
};
