// The gate's agent specs are reused until a file they come from changes (ADR 0176).
import {
  mkdirSync,
  mkdtempSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { loadAllSpecs } from "../src/adapters/definitions/agents.ts";
import {
  cachedSpecs,
  specLoader,
} from "../src/adapters/definitions/spec-cache.ts";
import type { PluginRoot } from "../src/core/domain/plugin-root.ts";
import { prolog } from "./prolog.ts";

const agentMd = (canMessage: string, extra = "") =>
  `---\nname: X\ndescription: An agent.\nrunner: claude-sdk\nmodel: sonnet\nworkspace: .\ncan_message: ${canMessage}\n${extra}---\nYou are x.\n`;

function project() {
  const root = mkdtempSync(join(tmpdir(), "spec-cache-"));
  const agents = join(root, "agents");
  const write = (id: string, text: string) => {
    mkdirSync(join(agents, id), { recursive: true });
    writeFileSync(join(agents, id, "agent.md"), text);
  };
  write("a", agentMd("[b]"));
  write("b", agentMd("[]"));
  const memory = join(root, "memory");
  return { root, agents, memory, write };
}

/** A loader that counts full reads. */
function counted(agents: string, memory: string, roots: () => PluginRoot[]) {
  let reads = 0;
  const specs = specLoader(agents, roots, memory, () => {
    reads++;
    return loadAllSpecs(agents, roots, memory);
  });
  return { specs, reads: () => reads };
}

const ids = (specs: { id: string }[]) => specs.map((s) => s.id);

describe("the gate's specs", () => {
  // The actor's own spec comes with the input; every other agent's from the loader.
  it("a target broken by a same-size edit, removed or restored applies on the very next decision", async () => {
    const p = project();
    const { gate } = prolog(p.agents);
    const spec = loadAllSpecs(p.agents, [])[0]!;
    const send = () =>
      gate({
        agent: "a",
        spec,
        action: { kind: "create_task", agent: "b", input: "x" },
        thread: { id: "t", hops: 0, turns: 0 },
      });
    const accepts = (from: string) =>
      agentMd("[]", `accepts_tasks_from: [${from}]\n`);
    p.write("b", accepts("a"));
    expect((await send()).decision).toBe("allow");
    p.write("b", accepts("z"));
    expect((await send()).decision).toBe("deny");
    p.write("b", accepts("a").replace("claude-sdk", "claude-sdX"));
    expect((await send()).decision).toBe("deny");
    p.write("b", accepts("a"));
    expect((await send()).decision).toBe("allow");
    rmSync(join(p.agents, "b"), { recursive: true });
    expect((await send()).decision).toBe("deny");
    p.write("b", accepts("a"));
    expect((await send()).decision).toBe("allow");
  });
});

describe("specLoader", () => {
  it("does not read an unchanged folder again", () => {
    const p = project();
    const c = counted(p.agents, p.memory, () => []);
    expect(ids(c.specs())).toEqual(["a", "b"]);
    c.specs();
    c.specs();
    expect(c.reads()).toBe(1);
  });

  it("sees an agent added, removed and renamed at once", () => {
    const p = project();
    const c = counted(p.agents, p.memory, () => []);
    c.specs();
    p.write("c", agentMd("[]"));
    expect(ids(c.specs())).toEqual(["a", "b", "c"]);
    renameSync(join(p.agents, "c"), join(p.agents, "d"));
    expect(ids(c.specs())).toEqual(["a", "b", "d"]);
    rmSync(join(p.agents, "d"), { recursive: true });
    expect(ids(c.specs())).toEqual(["a", "b"]);
  });

  it("leaves a broken agent out and brings it back once a missing skill file exists", () => {
    const p = project();
    const c = counted(p.agents, p.memory, () => []);
    p.write("a", agentMd("[b]", "skills: [tidy]\n"));
    expect(ids(c.specs())).toEqual(["b"]);
    const dir = join(p.agents, "a", "skills", "tidy");
    mkdirSync(dir, { recursive: true });
    writeFileSync(
      join(dir, "SKILL.md"),
      "---\nname: tidy\ndescription: Tidies.\n---\nTidy up.\n",
    );
    expect(ids(c.specs())).toEqual(["a", "b"]);
  });

  it("sees a team added next to the agents", () => {
    const p = project();
    const c = counted(p.agents, p.memory, () => []);
    expect(c.specs()[0]?.team).toBeUndefined();
    mkdirSync(join(p.root, "teams", "crew"), { recursive: true });
    writeFileSync(
      join(p.root, "teams", "crew", "team.md"),
      "---\nname: Crew\nlead: a\nmembers: [b]\n---\nA crew.\n",
    );
    c.specs();
    expect(c.reads()).toBe(2);
  });

  it("reads again when the plugin roots change, trust included", () => {
    const p = project();
    let roots: PluginRoot[] = [];
    const c = counted(p.agents, p.memory, () => roots);
    c.specs();
    const plugin = mkdtempSync(join(tmpdir(), "spec-cache-plugin-"));
    roots = [{ definitionsDir: plugin, repoDir: plugin, serverRoot: plugin }];
    c.specs();
    expect(c.reads()).toBe(2);
    roots = [{ ...roots[0]!, trustedHash: "abc" }];
    c.specs();
    expect(c.reads()).toBe(3);
    writeFileSync(join(plugin, "plugin.md"), "x");
    c.specs();
    expect(c.reads()).toBe(4);
    roots = [];
    c.specs();
    expect(c.reads()).toBe(5);
  });

  it("a caller that changes a returned spec does not change the next one", () => {
    const p = project();
    const c = counted(p.agents, p.memory, () => []);
    const first = c.specs();
    first[0]!.canMessage.push("z");
    first[0]!.name = "changed";
    first.pop();
    const second = c.specs();
    expect(ids(second)).toEqual(["a", "b"]);
    expect(second[0]!.canMessage).toEqual(["b"]);
    expect(second[0]!.name).toBe("X");
  });

  it("reads in full, keeping nothing, when the signature cannot be taken", () => {
    let fail = false;
    let reads = 0;
    const specs = cachedSpecs(
      () => {
        if (fail) throw new Error("EACCES");
        return "same";
      },
      () => {
        reads++;
        return [];
      },
    );
    specs();
    fail = true;
    specs();
    specs();
    fail = false;
    specs();
    expect(reads).toBe(4);
  });
});
