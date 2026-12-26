// curl downloads into the worktree and does nothing else with local files.
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { loadSpecs } from "../src/adapters/definitions/agents.ts";
import { prolog } from "./prolog.ts";

const agentsDir = join(import.meta.dirname, "..", "agents");
const spec = loadSpecs(agentsDir).find((s) => s.id === "builder");
const { gate } = prolog(agentsDir);

const U = "https://example.com/f";

const answer = async (command: string) => {
  if (!spec) throw new Error("no builder");
  return gate({
    agent: "builder",
    spec,
    action: { kind: "tool", tool: "Bash", input: { command } },
    workdir: "/srv/app/data/worktrees/w",
    thread: { id: "task:t_1", hops: 0, turns: 0 },
  });
};
const decide = async (command: string) => (await answer(command)).decision;

describe("builder's curl writing a file named .git", () => {
  it.each([
    "curl -O https://example.com/.git",
    "curl -sSLO https://example.com/a/.git",
    "curl --remote-name https://example.com/.git/",
    'curl -O "https://example.com/.git?x=1"',
  ])("is denied: %s", async (command) => {
    expect(await answer(command)).toMatchObject({
      decision: "deny",
      rule: "builder:curl_download_only",
    });
  });

  it.each([
    "curl -O https://github.com/o/repo.git",
    "curl -O https://example.com/.gitignore",
    "curl https://example.com/.git",
  ])("is not denied: %s", async (command) => {
    expect(await decide(command)).not.toBe("deny");
  });
});

describe("builder's curl", () => {
  it.each([
    `curl -o /home/u/x ${U}`,
    `curl -o "/home/u/x" ${U}`,
    `curl -o '/home/u/x' ${U}`,
    `curl -o \\/home/u/x ${U}`,
    `curl -o/home/u/x ${U}`,
    `curl -so/home/u/x ${U}`,
    `curl -so /home/u/x ${U}`,
    `curl -o {/home/u/x,${U}}`,
    `curl --output "/home/u/x" ${U}`,
    `curl -D/home/u/x ${U}`,
    `curl -c/home/u/x ${U}`,
    `curl "-d" @a.txt ${U}`,
    `curl "-T" a.txt ${U}`,
    `curl "--data" @a.txt ${U}`,
    `curl "-K" a.txt ${U}`,
    "curl --url file:///etc/passwd",
    "curl file:/etc/passwd",
    `curl -J -O ${U}`,
    `curl --netrc ${U}`,
    `curl -o '#1' "https://example.com/{a}"`,
    `curl "-o" "../x" ${U}`,
    `curl -sSL -o .git/config ${U}`,
  ])("is denied: %s", async (command) => {
    expect(await decide(command)).toBe("deny");
  });

  it.each([
    "curl '{file}:/etc/hosts'",
    "curl '[f-f]ile:/etc/hosts'",
    "curl gopher:/127.0.0.1:70/_x",
    "curl 'http://example.com/[1-3]'",
    "curl 'https://example.com/{a,b}'",
    "curl example.com/x",
    "curl localhost:3000",
  ])("takes only http and https URLs written out: %s", async (command) => {
    expect(await decide(command)).toBe("deny");
  });

  it.each([
    "curl http://example.com/f",
    "curl http://localhost:3000",
    `curl -o tests/fixtures/a.pdf ${U}`,
    `curl -sSL -o a.pdf ${U}`,
    `curl -so a.pdf ${U}`,
    `curl -oa.pdf ${U}`,
    `curl --output=a.pdf ${U}`,
    `curl --output a.pdf ${U}`,
    `curl -I ${U}`,
    `curl -fsSL --max-time 30 --retry 2 -O ${U}`,
    `curl --fail --silent --show-error --location -o a ${U}`,
    `curl "${U}"`,
  ])("is not denied: %s", async (command) => {
    expect(await decide(command)).not.toBe("deny");
  });
});
