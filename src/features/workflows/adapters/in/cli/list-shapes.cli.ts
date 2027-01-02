import { table } from "../../../../../adapters/in/cli/table.ts";
import { UsageError } from "../../../../../adapters/in/cli/usage-error.ts";
import { ListShapesQuery } from "../../../queries/list-shapes/list-shapes.query.ts";
import { type Ctx, HUMAN } from "./format.cli.ts";

export function listShapesCommand(ctx: Ctx, args: string[]): void {
  if (args.length > 0) throw new UsageError("shapes list takes no argument");
  const all = ctx.flags.all === true;
  const shapes = ctx.features.shapes.list.execute(
    new ListShapesQuery(
      HUMAN,
      all ? ["active", "draft", "archived", "expired"] : ["active"],
    ),
  );
  if (ctx.json) {
    ctx.out(JSON.stringify({ shapes }));
    return;
  }
  if (shapes.length === 0) {
    ctx.out(all ? "no shapes" : "no active shapes; --all shows the others");
    return;
  }
  const rows = shapes.map((s) => [
    // An ephemeral shape is named by its id, so its name is said beside it.
    s.ref === s.id ? `${s.id} (${s.name})` : s.ref,
    s.scope,
    `v${s.version}`,
    s.origin.kind,
    ...(all ? [s.status] : []),
    s.title,
  ]);
  for (const line of table(rows)) ctx.out(line);
}
