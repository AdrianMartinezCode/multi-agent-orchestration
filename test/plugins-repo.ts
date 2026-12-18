// Test helper: a git repo under a temp "home" that carries the audio fixture
// plugin. `register` needs a git repo under the human's home folder, and the
// fixture lives inside this repo, so each test copies it. `os.homedir()` reads
// `$HOME`, so a test points HOME at its temp home (`tempHome`).
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const FIXTURE = join(
  import.meta.dirname,
  "fixtures",
  "plugins",
  "audio",
  ".agentbus",
);

/** A fresh temp folder to stand for the human's home; `drop` removes it. */
export function tempHome(): { home: string; drop: () => void } {
  const home = mkdtempSync(join(tmpdir(), "plugins-home-"));
  return { home, drop: () => rmSync(home, { recursive: true, force: true }) };
}

/**
 * `<home>/<name>`: a git repo with the audio fixture as its `.agentbus/`,
 * optionally with an `agent.ts` for the mixer (code the trust hash pins).
 */
export function pluginRepo(
  home: string,
  name = "audio-repo",
  opts: { code?: boolean } = {},
): string {
  const dir = join(home, name);
  mkdirSync(join(dir, ".git"), { recursive: true });
  cpSync(FIXTURE, join(dir, ".agentbus"), { recursive: true });
  if (opts.code) {
    writeFileSync(
      join(dir, ".agentbus", "agents", "mixer", "agent.ts"),
      "export const x = 1;\n",
    );
  }
  return dir;
}
