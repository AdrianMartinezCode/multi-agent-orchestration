// A plugin agent that could do the work of a core agent is flagged, never
// refused: `validate` returns a warning (`overlaps_core`) when a plugin agent's
// bare name is a core agent's id or a usual alias of one. The disk source and
// the file registry run on temp folders, as in test/plugins-registry.test.ts.
import { cpSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { DiskPluginSource } from "../src/features/plugins/adapters/disk-source.ts";
import { FilePluginRegistry } from "../src/features/plugins/adapters/file-registry.ts";
import type { PluginsDeps } from "../src/features/plugins/app/deps.ts";
import { register } from "../src/features/plugins/app/register.ts";
import { validate } from "../src/features/plugins/app/validate.ts";
import { overlapsCore } from "../src/features/plugins/domain/overlap.ts";
import { testClock } from "./clock.ts";
import { Harness } from "./harness.ts";

const FIXTURE = join(
  import.meta.dirname,
  "fixtures",
  "plugins",
  "audio",
  ".agentbus",
);

// Core's agents as the wiring would list them. `reviewer` is left out so the
// fixture's own `audio.reviewer` is not the overlap under test.
const CORE = ["builder", "scout", "architect", "verifier"];

let h: Harness;
let home: string;
let deps: PluginsDeps;

beforeEach(() => {
  h = new Harness();
  home = mkdtempSync(join(tmpdir(), "plugins-home-"));
  deps = {
    registry: new FilePluginRegistry(join(h.root, "data", "plugins.json")),
    source: new DiskPluginSource({ home }),
    clock: testClock(() => Date.parse("2026-12-18T10:00:00Z")),
    serverRoot: h.root,
    tasks: { store: h.store },
    coreAgents: () => CORE,
  };
});
afterEach(() => {
  h.cleanup();
  rmSync(home, { recursive: true, force: true });
});

/** A git repo under `home` carrying the audio fixture, plus a copy of its mixer named `agent` if given. */
function repo(agent?: string): string {
  const dir = join(home, "audio-repo");
  mkdirSync(join(dir, ".git"), { recursive: true });
  cpSync(FIXTURE, join(dir, ".agentbus"), { recursive: true });
  if (agent) {
    const agents = join(dir, ".agentbus", "agents");
    cpSync(join(agents, "mixer"), join(agents, agent), { recursive: true });
  }
  return dir;
}

describe("validate warns when a plugin agent overlaps a core agent", () => {
  it("warns overlaps_core for an alias of a core agent, and reports no error", () => {
    const out = validate(deps, repo("dev"));
    expect(out.agents).toContain("audio.dev");
    expect(out.errors).toEqual([]);
    expect(out.warnings).toHaveLength(1);
    const [warning] = out.warnings;
    expect(warning).toMatchObject({ code: "overlaps_core" });
    expect(warning?.problem).toBe(
      "agent audio.dev could maybe do the same work as default agent builder",
    );
  });

  it("has no warning for an agent whose name overlaps nothing", () => {
    const out = validate(deps, repo());
    expect(out.agents).toContain("audio.mixer");
    expect(out.warnings).toEqual([]);
  });

  it("warns for an agent named exactly like a core agent", () => {
    const out = validate(deps, repo("scout"));
    expect(out.errors).toEqual([]);
    expect(out.warnings).toHaveLength(1);
    expect(out.warnings[0]).toMatchObject({ code: "overlaps_core" });
    expect(out.warnings[0]?.problem).toBe(
      "agent audio.scout could maybe do the same work as default agent scout",
    );
  });

  it("never blocks: the plugin registers with an overlapping agent", () => {
    const dir = repo("dev");
    expect(register(deps, { path: dir })).toMatchObject({
      id: "audio",
      path: dir,
      enabled: true,
    });
    expect(deps.registry.read().map((e) => e.id)).toEqual(["audio"]);
  });
});

describe("overlapsCore", () => {
  it("returns the core agent an alias stands for", () => {
    expect(overlapsCore("dev", ["builder"])).toBe("builder");
    expect(overlapsCore("qa", ["verifier"])).toBe("verifier");
    expect(overlapsCore("designer", ["architect"])).toBe("architect");
  });

  it("returns the core agent when the name is its id", () => {
    expect(overlapsCore("scout", ["builder", "scout"])).toBe("scout");
  });

  it("returns null for a name that overlaps nothing", () => {
    expect(overlapsCore("mixer", ["builder", "scout"])).toBeNull();
  });

  it("counts an alias only when the aliased core agent exists", () => {
    expect(overlapsCore("dev", ["scout", "reviewer"])).toBeNull();
    expect(overlapsCore("dev", [])).toBeNull();
  });
});
