import { table } from "../../../../../adapters/in/cli/table.ts";
import { UsageError } from "../../../../../adapters/in/cli/usage-error.ts";
import { SwitchDefaultShapesCommand } from "../../../commands/switch-default-shapes/switch-default-shapes.command.ts";
import type {
  DefaultState,
  DefaultSwitched,
} from "../../../domain/model/default-shape.ts";
import { ListDefaultShapesQuery } from "../../../queries/list-default-shapes/list-default-shapes.query.ts";
import { type Ctx, HUMAN } from "./format.cli.ts";

const names = (list: readonly string[]) =>
  list.map((n) => `\`${n}\``).join(", ");

function notes(d: DefaultState): string {
  return [
    ...(d.system ? ["system: the server starts it"] : []),
    ...(d.neededBy.length > 0 ? [`needed by ${names(d.neededBy)}`] : []),
    ...(d.switchedOn ? [] : ["switched off"]),
    // One that is switched off says enough with that.
    ...(d.offFor && d.switchedOn
      ? [`nests \`${d.offFor}\`, which is not active`]
      : []),
  ].join("; ");
}

function states(ctx: Ctx): void {
  const defaults = ctx.features.shapes.listDefaults.execute(
    new ListDefaultShapesQuery(),
  );
  if (ctx.json) {
    ctx.out(JSON.stringify({ defaults }));
    return;
  }
  if (defaults.length === 0) {
    ctx.out("no defaults");
    return;
  }
  const rows = defaults.map((d) => [
    d.name,
    d.status === "missing" ? "not in the store" : d.status,
    d.version === null ? "-" : `v${d.version}`,
    notes(d),
  ]);
  for (const line of table(rows)) ctx.out(line);
}

/** What changed, what stayed on and why, and what no longer passes. */
function told({ name, on, kept, sync }: DefaultSwitched): string[] {
  const asked = (n: string) => name === null || name === n;
  const lines = [
    `switched ${name === null ? "all defaults" : `\`${name}\``} ${on ? "on" : "off"}`,
  ];
  for (const d of sync.defaults) {
    const because = d.offFor
      ? `, because it nests \`${d.offFor}\`, which is not active`
      : "";
    if (d.changes.length > 0 || (because && asked(d.name))) {
      const said: string[] = d.changes.length > 0 ? [...d.changes] : [];
      if (!said.includes("archived") && d.status === "archived") {
        said.push("archived");
      }
      lines.push(`  ${d.name}: ${said.join(", ")}${because}`);
    }
    if (on || !asked(d.name) || d.status !== "active") continue;
    if (d.system) {
      lines.push(`  ${d.name} stays on: the server starts it`);
    } else if (d.neededBy) {
      lines.push(
        `  ${d.name} stays on: ${names(d.neededBy)} needs it, which the server starts`,
      );
    }
  }
  for (const k of kept) {
    lines.push(`  \`${k.name}\` keeps its own setting: ${k.on ? "on" : "off"}`);
  }
  return [...lines, ...sync.problems.map((p) => p.problem)];
}

export function defaultShapesCommand(ctx: Ctx, args: string[]): void {
  const [verb, name, extra] = args;
  if (verb === undefined) {
    states(ctx);
    return;
  }
  if ((verb !== "on" && verb !== "off") || extra !== undefined) {
    throw new UsageError("shapes defaults takes: on|off [<name>]");
  }
  const switched = ctx.features.shapes.switchDefaults.execute(
    new SwitchDefaultShapesCommand(HUMAN, name ?? null, verb === "on"),
  );
  if (ctx.json) {
    ctx.out(JSON.stringify(switched));
    return;
  }
  for (const line of told(switched)) ctx.out(line);
}
