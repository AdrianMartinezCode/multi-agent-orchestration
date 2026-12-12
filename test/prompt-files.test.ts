// `user/USER.md` and `agents/<id>/SOUL.md` in the system message (ADR 0097):
// read fresh on every load, comments stripped, USER capped, placed after the
// role and before Runtime, for every runner.
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { claudeSystemPrompt } from "../src/adapters/claude/args.ts";
import { FsAgent as Agent } from "../src/adapters/definitions/agents.ts";
import { systemMessage } from "../src/core/app/context.ts";
import { promptText, USER_MAX_CHARS } from "../src/core/domain/prompt-files.ts";

function project(files: { user?: string; soul?: string } = {}) {
  const root = mkdtempSync(join(tmpdir(), "prompt-files-"));
  const dir = join(root, "agents", "ops");
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    join(dir, "agent.md"),
    "---\nrunner: native\nmodel: fake\n---\nYou are ops.\n",
  );
  if (files.soul !== undefined) writeFileSync(join(dir, "SOUL.md"), files.soul);
  if (files.user !== undefined) writeUser(root, files.user);
  return { root, agent: new Agent({ dir }) };
}

function writeUser(root: string, text: string) {
  mkdirSync(join(root, "user"), { recursive: true });
  writeFileSync(join(root, "user", "USER.md"), text);
}

describe("promptText", () => {
  it("strips HTML comments", () => {
    expect(promptText("# U\n<!-- hint -->\n- Always X.\n")).toBe(
      "# U\n\n- Always X.",
    );
  });

  it("is empty for a template with only headings and comments", () => {
    expect(promptText("# USER.md\n\n<!-- - Always X.\n-->\n")).toBe("");
  });
});

describe("soul and user in the system message", () => {
  it("come after the role and before Runtime, soul first", () => {
    const { agent } = project({
      soul: "Dry, brief, no cheerleading.",
      user: "# USER.md\n- Never push to main.\n",
    });
    const spec = agent.load();
    const text = systemMessage(spec);
    const role = text.indexOf("You are ops.");
    const soul = text.indexOf("## Soul");
    const user = text.indexOf("## The human");
    const runtime = text.indexOf("## Runtime");
    expect(role).toBe(0);
    expect(soul).toBeGreaterThan(role);
    expect(user).toBeGreaterThan(soul);
    expect(runtime).toBeGreaterThan(user);
    expect(text).toContain("Dry, brief, no cheerleading.");
    expect(text).toContain("- Never push to main.");
    expect(text).toContain("propose the exact line to the human");
    expect(claudeSystemPrompt(spec, "/wt")).toContain("- Never push to main.");
  });

  it("are left out when missing or empty", () => {
    const { agent } = project({ user: "# USER.md\n<!-- none yet -->\n" });
    const spec = agent.load();
    expect(spec.soul).toBeUndefined();
    expect(spec.user).toBeUndefined();
    const text = systemMessage(spec);
    expect(text).not.toContain("## Soul");
    expect(text).not.toContain("## The human");
  });

  it("are read again every load: an edit shows on the next turn", () => {
    const { root, agent } = project({ user: "- Prefer tabs.\n" });
    expect(systemMessage(agent.load())).toContain("Prefer tabs.");
    writeUser(root, "- Prefer spaces.\n");
    const text = systemMessage(agent.load());
    expect(text).toContain("Prefer spaces.");
    expect(text).not.toContain("Prefer tabs.");
  });

  it("caps USER.md and says it was cut", () => {
    const line = "- Prefer short answers.\n";
    const { agent } = project({ user: line.repeat(400) });
    const user = agent.load().user ?? "";
    expect(user.length).toBeLessThan(USER_MAX_CHARS + 200);
    expect(user).toContain("[…cut: user/USER.md is over 4,000 characters");
  });
});
