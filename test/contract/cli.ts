// Characterization of the CLI: every help text, and what the commands that
// only read print over the seeded database, run in-process without a server.
import { cpSync } from "node:fs";
import { join } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { adapterRegistry } from "../../src/features/adapter-registry.ts";
import { main } from "../../src/main/cli-main.ts";
import { snapshot } from "./snapshot.ts";
import type { Opened, World } from "./world.ts";

/** The commands `cli-main.ts` handles itself; the features register theirs. */
const BUILT_IN = [
  "send",
  "run",
  "log",
  "serve",
  "models",
  "teams",
  "gate",
  "cancel",
  "external",
  "wait-notices",
  "mcp-stdio",
  "worktrees",
];

const RULES = join(import.meta.dirname, "..", "..", "rules");

type Args = string[] | ((o: Opened) => string[]);

/** The seeded task whose input starts with `input`. */
function task(o: Opened, input: string) {
  const found = o.store.tasks
    .list({ limit: 1000, allUnfinished: true })
    .find((t) => t.input.startsWith(input));
  if (!found) throw new Error(`no seeded task '${input}'`);
  return found.id;
}

const GIT_STATUS = "tool('Bash',bash('git status','git status'))";

/** Commands that only read, and the ways they refuse. */
const RUNS: Args[] = [
  [],
  ["no-such-command"],
  ["log", "--no-such-flag"],
  ["log"],
  ["log", "--thread", "t-demo-code"],
  ["log", "--limit", "3"],
  ["log", "--limit", "0"],
  ["models"],
  ["teams"],
  ["teams", "--json"],
  ["external", "list"],
  ["external"],
  ["send"],
  ["cancel"],
  ["mcp-stdio"],
  ["wait-notices"],
  ["serve", "--port", "0"],
  ["run", "--parallel", "0"],
  ["worktrees", "--report"],
  ["worktrees", "--prune", "--report"],
  ["gate"],
  ["gate", "explain", "builder", "tool('Bash', 'git status')"],
  ["gate", "explain", "builder", "(("],
  ["gate", "explain", "nobody", "list_agents"],
  ["gate", "trace", "999999"],
  ["gate", "explain", "builder", GIT_STATUS],
  ["gate", "explain", "builder", GIT_STATUS, "--fact", "tainted"],
  ["questions"],
  ["answer"],
  ["answer", "none", "Yes."],
  ["approvals"],
  ["approve"],
  ["approve", "none"],
  ["reject"],
  ["reject", "none"],
  ["workflows"],
  ["workflows", "--json"],
  ["shapes"],
  ["shapes", "list"],
  ["shapes", "list", "--all", "--json"],
  ["shapes", "show", "none"],
  ["shapes", "defaults"],
  ["plan"],
  ["plan", "t_00000000"],
  (o) => ["plan", task(o, "Workflow: adaptive-change\nWorkspace")],
  (o) => ["plan", task(o, "Workflow: adaptive-change\nWorkspace"), "--json"],
  (o) => ["plan", task(o, "Compare durable queues")],
  ["memory"],
  ["memory", "builder"],
  ["memory", "builder", "--json"],
  ["memory", "nobody"],
  ["memory", "--projects"],
  ["memory", "--claude", "/home/demo/repo"],
  ["memory", "changes"],
  ["memory", "changes", "--all", "--json"],
  ["memory", "import", "--dry-run"],
  ["memory", "confirm", "none"],
  ["memory", "reject", "none"],
  ["feedback"],
  ["feedback", "--json"],
  (o) => ["feedback", task(o, "Compare durable queues")],
  ["feedback", "t_00000000"],
  ["feedback", "reactions", "status"],
  ["feedback", "confirm", "fb_00000000"],
  ["plugins"],
  ["plugins", "--json"],
  ["plugins", "format"],
  ["plugins", "validate", "audio"],
  ["plugins", "validate", "none"],
  ["evals"],
  ["evals", "scorecard", "builder"],
  ["evals", "scorecard", "team:dev", "--json"],
  ["evals", "scorecard", "nobody"],
  ["evals", "runs"],
  ["evals", "runs", "reviewer", "--json"],
  ["evals", "show", "run-demo-1"],
  ["evals", "show", "none"],
  ["evals", "calibration"],
  ["evals", "calibration", "--rubric", "overall", "--json"],
  ["evals", "self"],
  ["evals", "reports"],
  ["evals", "reports", "--json"],
  ["evals", "labelling"],
  ["evals", "labelling", "--json"],
  ["evals", "run"],
  ["evals", "label"],
  ["evals", "report"],
  ["skills"],
  ["skills", "list"],
  ["skills", "show", "none"],
];

export function cliSuite(world: () => World) {
  describe("cli", () => {
    // The commands look for the gate's rules beside the agents folder.
    beforeAll(() => {
      cpSync(RULES, join(world().root, "rules"), { recursive: true });
    });

    /** Runs `pnpm cli <args>` on a fresh copy of the seeded data. */
    async function run(args: Args) {
      const o = world().open();
      const own = typeof args === "function" ? args(o) : args;
      o.close();
      const root = world().root;
      const out: string[] = [];
      const err: string[] = [];
      const code = await main(
        [
          ...own,
          "--db",
          join(root, "data", "agents.db"),
          "--agents",
          join(root, "agents"),
          "--memory",
          join(root, "data", "memory"),
          "--models",
          join(root, "config", "models.json"),
        ],
        {
          out: (line) => out.push(line),
          err: (line) => err.push(line),
        },
      );
      return { args: own, code, out, err };
    }

    const lines = (text: string[]) => text.join("\n").split("\n");

    /** `--json` output as data, so the masker reads it; else its lines. */
    function shown(out: string[]) {
      try {
        return { json: JSON.parse(out.join("\n")) as unknown };
      } catch {
        return lines(out);
      }
    }

    const commands = () => [...BUILT_IN, ...adapterRegistry.cli.keys()].sort();

    it("prints the help texts", async () => {
      const entries: Record<string, unknown> = {};
      let usage = "";
      for (const args of [
        ["--help"],
        ...commands().map((c) => [c, "--help"]),
      ]) {
        const o = world().open();
        o.close();
        const out: string[] = [];
        const code = await main(args, {
          out: (line) => out.push(line),
          err: () => {},
        });
        const text = out.join("\n");
        // A command without a help of its own prints the whole usage again.
        const again = text === usage;
        if (args.length === 1) usage = text;
        entries[args.join(" ")] = {
          code,
          out: again ? "<as --help>" : lines(out),
        };
      }
      snapshot("cli-help", world().mask(entries, 1000) as object as never);
    });

    it("prints what the read-only commands show", async () => {
      const entries: Record<string, unknown> = {};
      for (const [index, args] of RUNS.entries()) {
        const got = await run(args);
        // Named by the case, not by the ids the arguments may hold.
        const name =
          typeof args === "function"
            ? `case ${index} ${got.args[0]}`
            : args.join(" ") || "(no arguments)";
        const usageError = got.code === 2 && got.err.length > 0;
        entries[name] = world().mask(
          {
            ...(typeof args === "function" && { args: got.args }),
            code: got.code,
            out: shown(got.out),
            // The whole usage follows a usage error; its own entry has it.
            err: usageError
              ? lines(got.err).slice(0, 1)
              : got.err.length > 0
                ? lines(got.err)
                : [],
          },
          30,
        );
      }
      snapshot("cli-output", entries);
    });

    it("runs a case of every command", () => {
      const run = new Set(RUNS.map((a) => (Array.isArray(a) ? a[0] : "")));
      expect(commands().filter((c) => !run.has(c))).toEqual([]);
    });
  });
}
