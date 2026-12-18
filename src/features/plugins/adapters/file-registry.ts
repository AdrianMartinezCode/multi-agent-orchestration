// `data/plugins.json`, read on every call and written through a temp file and a
// rename, so a reader never sees half a write (ADR 0154, decision 5).
import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { dirname } from "node:path";
import type { PluginEntry } from "../domain/plugin.ts";
import type { PluginRegistry } from "../ports/registry.ts";

/** The file's own names for the fields (snake_case, as the plan writes them). */
type Row = {
  id: string;
  path: string;
  enabled: boolean;
  trusted_hash: string;
  workspaces: string[];
  added_at: string;
};

const isStrings = (v: unknown): v is string[] =>
  Array.isArray(v) && v.every((x) => typeof x === "string");

export class FilePluginRegistry implements PluginRegistry {
  constructor(private readonly file: string) {}

  read(): PluginEntry[] {
    if (!existsSync(this.file)) return [];
    let data: unknown;
    try {
      data = JSON.parse(readFileSync(this.file, "utf8"));
    } catch (err) {
      throw new Error(
        `${this.file}: not valid JSON (${(err as Error).message})`,
      );
    }
    const rows = (data as { plugins?: unknown } | null)?.plugins;
    if (!Array.isArray(rows)) {
      throw new Error(`${this.file}: "plugins" must be a list`);
    }
    return rows.map((r: Partial<Row>, i) => {
      if (
        typeof r?.id !== "string" ||
        typeof r.path !== "string" ||
        typeof r.enabled !== "boolean" ||
        typeof r.trusted_hash !== "string" ||
        !isStrings(r.workspaces) ||
        typeof r.added_at !== "string"
      ) {
        throw new Error(`${this.file}: plugins[${i}] is not a plugin entry`);
      }
      return {
        id: r.id,
        path: r.path,
        enabled: r.enabled,
        trustedHash: r.trusted_hash,
        workspaces: r.workspaces,
        addedAt: r.added_at,
      };
    });
  }

  write(entries: PluginEntry[]): void {
    const plugins: Row[] = entries.map((e) => ({
      id: e.id,
      path: e.path,
      enabled: e.enabled,
      trusted_hash: e.trustedHash,
      workspaces: e.workspaces,
      added_at: e.addedAt,
    }));
    mkdirSync(dirname(this.file), { recursive: true });
    const tmp = `${this.file}.${process.pid}.tmp`;
    writeFileSync(tmp, `${JSON.stringify({ plugins }, null, 2)}\n`);
    renameSync(tmp, this.file);
  }
}
