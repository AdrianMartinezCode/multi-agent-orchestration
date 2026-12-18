// The runtime import rule for a plugin's code (ADR 0154): code under a snapshot
// (`<server>/data/plugin-code/<plugin>/<hash>/`) may import only files inside
// that snapshot and `node:*` built-ins. The hook refuses everything else when
// Node resolves it, so a construct the static lexer cannot see (a computed
// createRequire, an import() it missed) still ends in a load error. It covers
// import and require alike, and only importers inside a snapshot: core and the
// rest of the server resolve as before.
import { registerHooks } from "node:module";
import { fileURLToPath } from "node:url";
import { within } from "../../core/domain/plugin-code.ts";

const SNAPSHOT =
  /[/\\]data[/\\]plugin-code[/\\][a-z0-9-]+[/\\][0-9a-f]{64}(?=[/\\])/;
const RELATIVE = /^(?:\.{1,2}(?:[/\\]|$)|[/\\])/;

/** The snapshot folder the importer is in, if it is in one. */
function snapshotOf(parentURL: string | undefined): string | undefined {
  if (!parentURL?.startsWith("file:")) return undefined;
  const path = fileURLToPath(parentURL);
  const found = SNAPSHOT.exec(path);
  return found ? path.slice(0, found.index + found[0].length) : undefined;
}

function refuse(specifier: string, why: string): never {
  throw new Error(
    `refused import '${specifier}': ${why} (a plugin's code may import only files inside its trusted .agentbus/ snapshot and node:* built-ins)`,
  );
}

type Resolve = Parameters<typeof registerHooks>[0]["resolve"];

/** The resolve hook: for an importer in a snapshot, `node:*` and files inside it only. */
export const guardResolve: NonNullable<Resolve> = (
  specifier,
  context,
  nextResolve,
) => {
  const snapshot = snapshotOf(context.parentURL);
  if (!snapshot || specifier.startsWith("node:")) {
    return nextResolve(specifier, context);
  }
  if (!RELATIVE.test(specifier)) {
    refuse(specifier, "a package, built-in or URL outside the snapshot");
  }
  const resolved = nextResolve(specifier, context);
  if (
    !resolved.url.startsWith("file:") ||
    !within(snapshot, fileURLToPath(resolved.url))
  ) {
    refuse(specifier, `it resolves to ${resolved.url}, outside the snapshot`);
  }
  return resolved;
};

let installed = false;

/** Registers the hook once for the process; every plugin snapshot is guarded from then on. */
export function installImportGuard(): void {
  if (installed) return;
  registerHooks({ resolve: guardResolve });
  installed = true;
}
