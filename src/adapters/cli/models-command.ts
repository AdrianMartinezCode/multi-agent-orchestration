import { ModelCatalog } from "../../core/app/models/catalog.ts";
import type { Clock } from "../../ports/clock.ts";
import type { ModelFactory } from "../../ports/models.ts";
import { loadSpecs } from "../definitions/agents.ts";
import { loadModelsConfig } from "../definitions/models.ts";
import type { CommandContext } from "./commands.ts";

/** The command only reads the catalog's view, so it builds no client. */
const viewOnly: ModelFactory = {
  create: () => {
    throw new Error("the models command builds no model");
  },
};

/**
 * Prints the catalog (ADR 0062): providers and whether their key is set,
 * models, chains, routers, and what each native and agy agent uses. Never a key.
 */
export function models(
  ctx: CommandContext,
  clock: Clock,
  file?: string,
  env: NodeJS.ProcessEnv = process.env,
): void {
  const catalog = new ModelCatalog(
    loadModelsConfig(file),
    clock,
    env,
    viewOnly,
  );
  const view = catalog.view();
  ctx.out("providers:");
  for (const p of view.providers) {
    const key = p.keyEnv
      ? `${p.keyEnv} ${p.keySet ? "set" : "NOT SET"}`
      : "no key";
    ctx.out(`  ${p.name}  ${p.baseURL}  (${key})`);
  }
  ctx.out("models:");
  for (const m of view.models) {
    const extras = [
      m.context && `context ${m.context}`,
      m.tools === false && "no tools",
      m.limits?.rpm && `${m.limits.rpm} rpm`,
      m.limits?.rpd && `${m.limits.rpd} rpd`,
      m.price && `$${m.price.input}/$${m.price.output} per M`,
    ].filter(Boolean);
    const tail = extras.length > 0 ? `  (${extras.join(", ")})` : "";
    ctx.out(`  ${m.name}  ${m.provider}/${m.model}${tail}`);
  }
  ctx.out("chains:");
  for (const c of view.chains) {
    ctx.out(`  ${c.name}  ${c.models.join(" > ")}  [${c.strategy}]`);
  }
  ctx.out("routers:");
  for (const r of view.routers) {
    ctx.out(`  ${r.name}`);
    for (const rule of r.rules) {
      ctx.out(`    ${rule.name}: ${JSON.stringify(rule.when)} → ${rule.use}`);
    }
    ctx.out(`    default → ${r.default}`);
  }
  const users = loadSpecs(ctx.agentsDir).filter(
    (s) => (s.route === "provider" || s.route === "antigravity") && s.model,
  );
  ctx.out(users.length > 0 ? "agents:" : "agents: none use a provider route");
  for (const spec of users) {
    if (!spec.model) continue;
    // An agy agent's model is one of agy's slugs, not a catalog name.
    const kind =
      spec.route === "antigravity"
        ? "antigravity-cli"
        : (catalog.kind(spec.model) ?? "unknown");
    ctx.out(
      `  ${spec.id}  ${spec.model}  (${kind === "model" ? "fixed" : kind})`,
    );
  }
}
