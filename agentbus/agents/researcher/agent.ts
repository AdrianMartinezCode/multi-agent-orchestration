// Search over the researcher's own notes in knowledge/ (ADR 0086): paper
// notes and engineering write-ups on research method, read-only.
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
// Types only, so the folder still loads when copied elsewhere (the tasks
// sandbox copies it): type imports are erased at run time.
import type { AgentDefinition } from "../../../src/sdk/agent.ts";

/** Every .md file under `dir`, as paths. */
function notes(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const path = join(dir, e.name);
    if (e.isDirectory()) return notes(path);
    return e.name.endsWith(".md") ? [path] : [];
  });
}

/** Lines holding every query word, best files first, up to `limit` lines. */
export function searchNotes(dir: string, query: string, limit = 20): string {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) throw new Error("query is empty");
  const hits: { file: string; line: number; text: string }[] = [];
  for (const file of notes(dir)) {
    readFileSync(file, "utf8")
      .split("\n")
      .forEach((text, i) => {
        const lower = text.toLowerCase();
        if (words.every((w) => lower.includes(w))) {
          hits.push({
            file: relative(dir, file),
            line: i + 1,
            text: text.trim(),
          });
        }
      });
  }
  if (hits.length === 0)
    return `No line in knowledge/ has all of: ${words.join(", ")}.`;
  const perFile = new Map<string, number>();
  for (const h of hits) perFile.set(h.file, (perFile.get(h.file) ?? 0) + 1);
  hits.sort(
    (a, b) =>
      (perFile.get(b.file) ?? 0) - (perFile.get(a.file) ?? 0) ||
      a.file.localeCompare(b.file) ||
      a.line - b.line,
  );
  const shown = hits
    .slice(0, limit)
    .map((h) => `knowledge/${h.file}:${h.line}: ${h.text.slice(0, 200)}`);
  const more =
    hits.length > limit ? [`(${hits.length - limit} more lines)`] : [];
  return [...shown, ...more].join("\n");
}

export default {
  tools: [
    {
      name: "search_knowledge",
      description:
        "Searches your knowledge/ notes (paper notes on deep research, verification and citation, and engineering write-ups) for lines holding every word of the query. Returns knowledge/<file>:<line> and the line; read the file for more. Use it when planning, or to check a method choice against the notes.",
      parameters: {
        type: "object",
        properties: {
          query: {
            type: "string",
            description:
              'Words that must all appear on a line, e.g. "citation accuracy".',
          },
          limit: {
            type: "integer",
            minimum: 1,
            maximum: 50,
            description: "Lines to return (default 20).",
          },
        },
        required: ["query"],
      },
      run: (args, ctx) =>
        searchNotes(
          join(ctx.dir, "knowledge"),
          String(args.query ?? ""),
          typeof args.limit === "number"
            ? Math.min(50, Math.max(1, Math.trunc(args.limit)))
            : 20,
        ),
    },
  ],
} satisfies AgentDefinition;
