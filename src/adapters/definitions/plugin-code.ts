// The code a plugin ships and what the trust hash pins (ADR 0154): each
// `agents/<name>/agent.ts`, the files it imports inside `.agentbus/`, and each
// `agents/<name>/events.json`; nothing else, so markdown reloads without trust.
import { createHash } from "node:crypto";
import {
  existsSync,
  readdirSync,
  readFileSync,
  realpathSync,
  statSync,
} from "node:fs";
import { join, relative, sep } from "node:path";
import {
  importRefs,
  importTarget,
  within,
} from "../../core/domain/plugin-code.ts";

/** A file the plugin's code reaches, and what is wrong with it. */
export type CodeProblem = { file: string; problem: string };

/** The files an agent's code reaches inside the plugin, and what it imports that it may not. */
export type AgentCode = { files: string[]; problems: CodeProblem[] };

const SOURCE = /\.(?:[cm]?[jt]s|[jt]sx)$/;

const sha256 = (data: Buffer | string): string =>
  createHash("sha256").update(data).digest("hex");

/** The agent folders of the plugin that have an `agent.ts` or an `events.json`. */
function agentFolders(definitionsDir: string): string[] {
  const agents = join(definitionsDir, "agents");
  if (!existsSync(agents)) return [];
  return readdirSync(agents, { withFileTypes: true })
    .filter((e) => e.isDirectory())
    .map((e) => e.name)
    .sort();
}

/** `agent.ts` and everything it imports, from `agents/<folder>` of a plugin. */
export function agentCode(definitionsDir: string, folder: string): AgentCode {
  const entry = join(definitionsDir, "agents", folder, "agent.ts");
  const code: AgentCode = { files: [], problems: [] };
  if (!existsSync(entry)) return code;
  const realDefs = realpathSync(definitionsDir);
  const seen = new Set<string>();
  const visit = (file: string): void => {
    if (seen.has(file)) return;
    seen.add(file);
    code.files.push(file);
    if (!SOURCE.test(file)) return;
    const flag = (problem: string) => code.problems.push({ file, problem });
    for (const ref of importRefs(readFileSync(file, "utf8"))) {
      if (ref.kind === "dynamic") {
        flag(
          "uses import(), require() or createRequire, which load code the trust hash does not pin",
        );
        continue;
      }
      const target = importTarget(ref.specifier, file);
      if (target.kind === "node") continue;
      if (target.kind === "package") {
        flag(
          `imports '${ref.specifier}', a package or URL outside .agentbus/ (only node:* and files inside .agentbus/ may be imported)`,
        );
        continue;
      }
      const real = existsSync(target.path)
        ? realpathSync(target.path)
        : target.path;
      if (!within(realDefs, real)) {
        flag(`imports '${ref.specifier}', which is outside .agentbus/`);
        continue;
      }
      if (existsSync(real) && statSync(real).isFile()) visit(real);
    }
  };
  visit(realpathSync(entry));
  return code;
}

/** Every file the trust hash pins, as paths relative to the plugin's folder, sorted. */
export function pluginCodeFiles(definitionsDir: string): string[] {
  const realDefs = realpathSync(definitionsDir);
  const files = new Set<string>();
  for (const folder of agentFolders(definitionsDir)) {
    for (const file of agentCode(definitionsDir, folder).files) {
      files.add(file);
    }
    const events = join(definitionsDir, "agents", folder, "events.json");
    if (existsSync(events)) files.add(realpathSync(events));
  }
  return [...files]
    .filter((f) => within(realDefs, f))
    .map((f) => relative(realDefs, f).split(sep).join("/"))
    .sort();
}

/** One hash of the pinned code: file names and contents in a fixed order. */
export function pluginCodeHash(definitionsDir: string): string {
  const realDefs = realpathSync(definitionsDir);
  const all = createHash("sha256");
  for (const rel of pluginCodeFiles(definitionsDir)) {
    all.update(`${rel}\0${sha256(readFileSync(join(realDefs, rel)))}\n`);
  }
  return all.digest("hex");
}

/** Every `.pl` file below `dir`; a plugin may carry none (its rules are data, ADR 0154). */
export function plFiles(dir: string): string[] {
  const found: string[] = [];
  const walk = (at: string): void => {
    for (const e of readdirSync(at, { withFileTypes: true })) {
      const path = join(at, e.name);
      if (e.isDirectory()) walk(path);
      else if (/\.pl$/i.test(e.name)) found.push(path);
    }
  };
  if (existsSync(dir)) walk(dir);
  return found.sort();
}
