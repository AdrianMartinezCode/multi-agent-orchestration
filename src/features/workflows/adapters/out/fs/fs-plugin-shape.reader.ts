// A plugin's `workflows/`: `<name>.json`, a shape as `define` takes it, and the
// older `<name>/WORKFLOW.md` folder. What one of them gets wrong is its own
// problem; the others are read.
import {
  existsSync,
  readdirSync,
  readFileSync,
  realpathSync,
  statSync,
} from "node:fs";
import { join, sep } from "node:path";
import {
  agentNamesFor,
  scopeOf,
} from "../../../../../adapters/out/definitions/agent-names.ts";
import { splitFrontmatter } from "../../../../../adapters/out/definitions/frontmatter.ts";
import { loadPlugins } from "../../../../../adapters/out/definitions/plugins.ts";
import type { LoadedPlugin } from "../../../../../core/plugin/domain/model/plugin-manifest.ts";
import type {
  PluginRoot,
  PluginRoots,
} from "../../../../../core/plugin/domain/model/plugin-root.ts";
import type { GraphProblem } from "../../../domain/model/graph-check-problem.ts";
import { folderGraph } from "../../../domain/model/plugin-folder.ts";
import {
  type FolderFileText,
  readFolder,
} from "../../../domain/model/plugin-folder-file.ts";
import {
  type PluginOwn,
  resolvedNames,
} from "../../../domain/model/plugin-names.ts";
import type {
  PluginShapeFile,
  PluginShapes,
} from "../../../domain/model/plugin-shape.ts";
import { textProblems } from "../../../domain/model/shape-name.ts";
import type { ShapeDraft } from "../../../domain/model/shape-request.ts";
import type { PluginShapeReader } from "../../../ports/out/plugin-shape.reader.ts";
import { readShapeContent } from "../json/shape-json.mapper.ts";

const SUFFIX = ".json";
const ROOT = "WORKFLOW.md";
const MAX_FILE_BYTES = 64 * 1024;

type Read = { draft: ShapeDraft } | { problems: readonly GraphProblem[] };

const no = (problem: string, at = "file"): Read => ({
  problems: [{ at, problem }],
});

/**
 * Why `path` is not read: it leaves `within` by a link, a link goes back to a
 * folder that it is in (`above`), or a file is too big.
 */
function unreadable(
  path: string,
  within: string,
  above: readonly string[] = [],
): string | undefined {
  const real = realpathSync(path);
  if (real !== within && !real.startsWith(`${within}${sep}`)) {
    return `\`${path}\` leaves the plugin through a link.`;
  }
  if (above.includes(real)) return `\`${path}\` links back to a folder above.`;
  const stat = statSync(real);
  if (stat.isFile()) {
    return stat.size > MAX_FILE_BYTES
      ? `\`${path}\` is larger than ${MAX_FILE_BYTES / 1024} KB.`
      : undefined;
  }
  for (const name of readdirSync(path)) {
    const why = unreadable(join(path, name), within, [...above, real]);
    if (why) return why;
  }
  return undefined;
}

const folders = (dir: string, sub: string, file: string): Set<string> => {
  const at = join(dir, sub);
  if (!existsSync(at)) return new Set();
  return new Set(
    readdirSync(at).filter((name) => existsSync(join(at, name, file))),
  );
};

/** The names `workflows/` offers, each with the forms it is written in. */
function offered(plugin: LoadedPlugin) {
  const dir = join(plugin.root.definitionsDir, "workflows");
  const forms = new Map<string, { json?: true; folder?: true }>();
  const add = (name: string, form: "json" | "folder") =>
    forms.set(name, { ...forms.get(name), [form]: true });
  for (const entry of existsSync(dir) ? readdirSync(dir) : []) {
    const path = join(dir, entry);
    if (existsSync(join(path, ROOT))) add(entry, "folder");
    else if (entry.endsWith(SUFFIX)) {
      add(entry.slice(0, -SUFFIX.length), "json");
    }
  }
  const only = plugin.manifest.contributes.workflows;
  const names = [...forms.keys()]
    .filter((name) => !only || only.includes(name))
    .sort();
  return { dir, forms, names };
}

function jsonDraft(path: string, name: string): Read {
  let json: unknown;
  try {
    json = JSON.parse(readFileSync(path, "utf8"));
  } catch (e) {
    return no(`It does not read as JSON: ${(e as Error).message}`);
  }
  const read = readShapeContent(json);
  if ("problems" in read) return read;
  const { graph, ...texts } = read.value;
  const problems = [...textProblems(texts)];
  if (texts.name !== name) {
    problems.push({
      at: "name",
      problem: `The shape is named \`${texts.name}\` and the file \`${name}${SUFFIX}\`; make them agree.`,
    });
  }
  return problems.length > 0 ? { problems } : { draft: { ...texts, graph } };
}

function textOf(dir: string, path: string): FolderFileText {
  const file = join(dir, path);
  return { file, path, ...splitFrontmatter(readFileSync(file, "utf8"), file) };
}

const titled = (name: string) =>
  name.charAt(0).toUpperCase() + name.slice(1).replaceAll("-", " ");

function folderDraft(
  plugin: LoadedPlugin,
  coreAgentsDir: string,
  path: string,
  name: string,
): Read {
  const names = agentNamesFor(plugin.agentsDir, scopeOf(plugin, coreAgentsDir));
  const markdown = (readdirSync(path, { recursive: true }) as string[])
    .map((file) => file.split(sep).join("/"))
    .filter((file) => file.endsWith(".md") && file !== ROOT)
    .sort();
  const root = textOf(path, ROOT);
  if ((root.data as { kind?: unknown } | null)?.kind === "adaptive") {
    return no(
      "An `adaptive` folder has no fixed steps, so no shape is made of it.",
      "kind",
    );
  }
  if (markdown.some((file) => file.endsWith(`/${ROOT}`))) {
    return no(
      "It has sub-workflows, which a folder does not turn into; write it as `.json` files.",
    );
  }
  const { description, folder } = readFolder(
    name,
    root,
    markdown.map((file) => textOf(path, file)),
    names,
  );
  const made = folderGraph(folder);
  if ("problem" in made) return no(made.problem);
  const draft = {
    name,
    title: titled(name),
    description,
    whenToUse: description,
    notFor: "",
    graph: made.graph,
  };
  const problems = textProblems(draft);
  return problems.length > 0 ? { problems } : { draft };
}

export class FsPluginShapeReader implements PluginShapeReader {
  constructor(
    private readonly roots: PluginRoots = [],
    /** Core's `agents/`, which a short agent name of a plugin falls back to. */
    private readonly coreAgentsDir: string = "agentbus/agents",
  ) {}

  all(): readonly PluginShapes[] {
    return loadPlugins(this.roots).plugins.map((p) => this.shapes(p));
  }

  of(repo: string): PluginShapes | null {
    const root: PluginRoot = {
      definitionsDir: join(repo, ".agentbus"),
      repoDir: repo,
      serverRoot: repo,
    };
    const [plugin] = loadPlugins([root]).plugins;
    return plugin ? this.shapes(plugin) : null;
  }

  private shapes(plugin: LoadedPlugin): PluginShapes {
    const id = plugin.manifest.id;
    try {
      const { dir, forms, names } = offered(plugin);
      const own: PluginOwn = {
        plugin: id,
        agents: folders(plugin.root.definitionsDir, "agents", "agent.md"),
        teams: folders(plugin.root.definitionsDir, "teams", "team.md"),
        shapes: new Set(names),
      };
      const within = realpathSync(plugin.root.definitionsDir);
      return {
        plugin: id,
        root: plugin.root.definitionsDir,
        own: {
          agents: [...own.agents].map((a) => `${id}.${a}`),
          teams: [...own.teams].map((t) => `team:${id}.${t}`),
        },
        files: names.map((name) =>
          this.file(plugin, own, within, dir, name, forms.get(name)),
        ),
      };
    } catch {
      // A `workflows/` that cannot be listed is the loader's error to report.
      return {
        plugin: id,
        root: plugin.root.definitionsDir,
        own: { agents: [], teams: [] },
        files: [],
      };
    }
  }

  private file(
    plugin: LoadedPlugin,
    own: PluginOwn,
    within: string,
    dir: string,
    name: string,
    forms: { json?: true; folder?: true } = {},
  ): PluginShapeFile {
    // With both forms the `.json` file is what is wrong.
    const path = join(dir, forms.json ? `${name}${SUFFIX}` : name);
    const head = { name, ref: `${own.plugin}.${name}`, path };
    let read: Read;
    try {
      const why = unreadable(path, within);
      if (forms.json && forms.folder) {
        read = no(
          `\`${name}.json\` and \`${name}/\` both name \`${name}\`; keep one.`,
          "name",
        );
      } else if (why) {
        read = no(why);
      } else {
        read = forms.json
          ? jsonDraft(path, name)
          : folderDraft(plugin, this.coreAgentsDir, path, name);
      }
    } catch (e) {
      read = no((e as Error).message);
    }
    if (!("draft" in read)) return { ...head, problems: read.problems };
    const { graph, problems } = resolvedNames(read.draft.graph, own);
    return problems.length > 0
      ? { ...head, problems }
      : { ...head, draft: { ...read.draft, name: head.ref, graph } };
  }
}
