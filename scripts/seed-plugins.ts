// Demo plugins for the page (ADR 0154, E5): the sandbox's own `plugins.json`
// beside its database lists the fixture plugins, with paths relative to the
// repo so nothing here names a real home folder, and a task for a plugin's
// agent with a subtask. `audio` loads, `video` has code that is not trusted
// (code off) and `faulty` has an agent with an error.
import { dirname, join } from "node:path";
import { pluginCodeHash } from "../src/adapters/definitions/plugin-code.ts";
import { FilePluginRegistry } from "../src/features/plugins/adapters/file-registry.ts";
import type { Store } from "../src/ports/store/store.ts";

const FIXTURES = join("test", "fixtures", "plugins");
const REPO = join(import.meta.dirname, "..");
const ADDED = "2026-12-18T09:00:00.000Z";

export function seedPlugins(store: Store, db: string): void {
  const entry = (id: string, trusted: boolean, folder = id) => {
    const path = join(FIXTURES, folder);
    return {
      id,
      path,
      enabled: true,
      // Hashed from the repo's own folder: the seeder may run from another cwd.
      trustedHash: trusted ? pluginCodeHash(join(REPO, path, ".agentbus")) : "",
      workspaces: [],
      addedAt: ADDED,
    };
  };
  new FilePluginRegistry(join(dirname(db), "plugins.json")).write([
    entry("audio", true),
    entry("video", false),
    // The fixture folder is `broken`; its id is `faulty`, so the index does not read "broken broken".
    entry("faulty", false, "broken"),
  ]);

  const t = store.tasks;
  const mix = t.create({
    agent: "audio.mixer",
    requestedBy: "human",
    input: "Ramp the master gain over 20 ms when a clip starts.",
    budgetUsd: 2,
  });
  t.setState(mix.id, "working");
  t.append(mix.id, "run.started", {
    messageId: "m-demo-p1",
    agent: "audio.mixer",
  });
  t.addCost(mix.id, 0.12);
  const review = t.create({
    agent: "audio.reviewer",
    requestedBy: "audio.mixer",
    parentTaskId: mix.id,
    input: "Review the gain ramp for clicks at the clip edges.",
    budgetUsd: 1,
  });
  t.setState(review.id, "working");
  t.append(review.id, "run.started", {
    messageId: "m-demo-p2",
    agent: "audio.reviewer",
  });
}
