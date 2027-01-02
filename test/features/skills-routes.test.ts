// The read routes of skills, end to end on a real SQLite file.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import Database from "better-sqlite3";
import { Hono } from "hono";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mapErrors } from "../../src/adapters/in/http/error.mapper.ts";
import { systemIds } from "../../src/adapters/out/system/ids.ts";
import { DecideSkillVersionCommand } from "../../src/features/skills/commands/decide-skill-version/decide-skill-version.command.ts";
import { DecideSkillVersionUseCase } from "../../src/features/skills/commands/decide-skill-version/decide-skill-version.use-case.ts";
import { SkillInUseError } from "../../src/features/skills/domain/errors/skill-in-use.error.ts";
import { SkillRefusedError } from "../../src/features/skills/domain/errors/skill-refused.error.ts";
import { systemClock } from "../clock.ts";
import {
  builder,
  filesOf,
  human,
  NOW,
  skillMd,
  world,
} from "../core/skills/support/skill-use-cases.ts";
import { Harness } from "../harness.ts";
import { prolog } from "../prolog.ts";
import { createApp } from "../support/app.ts";

const LATER = "2027-02-01T00:00:00.000Z";
const MARKER = "SECRET-BODY-MARKER";

let h: Harness;
let skills: ReturnType<typeof world>;
beforeEach(() => {
  h = new Harness();
  // The one agent, which lists the skill `demo`.
  const dir = join(h.root, "agents", "builder");
  mkdirSync(join(dir, "skills", "demo"), { recursive: true });
  writeFileSync(join(dir, "skills", "demo", "SKILL.md"), skillMd("demo"));
  writeFileSync(
    join(dir, "agent.md"),
    "---\nname: builder\ndescription: Builds.\nrunner: claude-sdk\nmodel: sonnet\nworkspace: .\nskills: [demo]\n---\nYou build.\n",
  );
  skills = world(h.store.skills);
});
afterEach(() => {
  vi.restoreAllMocks();
  h.cleanup();
});

function app() {
  const agentsDir = join(h.root, "agents");
  return createApp({
    ids: systemIds,
    clock: systemClock,
    store: h.store,
    agentsDir,
    token: "page-token",
    port: 7777,
    ...prolog(agentsDir),
  });
}

async function send(
  path: string,
  { method = "GET", token = "page-token" as string | null, on = app() } = {},
) {
  const res = await on.request(`http://127.0.0.1:7777/api/skills${path}`, {
    method,
    headers: {
      ...(token !== null && { authorization: `Bearer ${token}` }),
    },
  });
  const text = await res.text();
  return {
    status: res.status,
    text,
    // A route that is not there answers with plain text.
    body: text.startsWith("{") ? JSON.parse(text) : text,
  };
}

const names = async (query = "") =>
  (await send(query)).body.skills?.map((s: { name: string }) => s.name).sort();

const body = (name: string) => filesOf(name, `Does ${name}.`, MARKER);

const publish = (name: string, version: number) =>
  new DecideSkillVersionUseCase(h.store.skills, {
    now: () => Date.parse(LATER),
  }).execute(new DecideSkillVersionCommand(human, name, version, "published"));

/** `demo`, published at version 1, with version 2 waiting as a draft. */
function demoWithDraft() {
  const { skill } = skills.create({ files: body("demo"), tags: ["ops"] });
  skills.change({
    files: filesOf("demo", "Does more.", `${MARKER} 2`),
    publish: false,
  });
  return skill.id;
}

describe("/api/skills", () => {
  it("lists skills with their row and no file text", async () => {
    demoWithDraft();

    const listed = await send("");

    expect(listed.status).toBe(200);
    expect(listed.body.skills).toEqual([
      {
        id: expect.any(String),
        name: "demo",
        scope: "global",
        tags: ["ops"],
        status: "active",
        latestVersion: 2,
        publishedVersion: 1,
        description: "Does demo.",
        drafts: 1,
        used_by: ["builder"],
        changed: { by: builder, at: NOW },
      },
    ]);
    expect(listed.text).not.toContain(MARKER);
  });

  it("says a skill changed with its latest decision when that is later", async () => {
    demoWithDraft();
    publish("demo", 2);

    expect((await send("")).body.skills?.[0]).toMatchObject({
      publishedVersion: 2,
      drafts: 0,
      changed: { by: human, at: LATER },
    });
  });

  it("filters by scope, tag, agent, drafts and all", async () => {
    skills.create({ files: body("demo"), tags: ["ops"] });
    skills.create({ name: "waiting", publish: false });
    skills.create({ name: "local", scope: "project:x" });
    skills.create({ name: "gone" });
    for (const gone of h.store.skills.findByName("gone")) skills.archive(gone);

    expect(await names()).toEqual(["demo", "local", "waiting"]);
    expect(await names("?all=true")).toEqual([
      "demo",
      "gone",
      "local",
      "waiting",
    ]);
    expect(await names("?drafts=true")).toEqual(["waiting"]);
    expect(await names("?scope=project:x")).toEqual(["local"]);
    expect(await names("?tag=ops")).toEqual(["demo"]);
    expect(await names("?agent=builder")).toEqual(["demo"]);
  });

  it("answers 400 with the field to a bad filter value", async () => {
    for (const [field, value] of [
      ["scope", "nope"],
      ["tag", "nope"],
      ["drafts", "maybe"],
      ["all", "maybe"],
    ]) {
      expect(await send(`?${field}=${value}`)).toMatchObject({
        status: 400,
        body: { error: expect.any(String), field },
      });
    }
  });

  it("reads one skill without texts, and 404 for an unknown id", async () => {
    const id = demoWithDraft();

    const got = await send(`/${id}`);

    expect(got.status).toBe(200);
    expect(got.body).toMatchObject({
      skill: { id, name: "demo", latestVersion: 2, publishedVersion: 1 },
      versions: expect.arrayContaining([
        expect.objectContaining({ version: 1, by: builder }),
        expect.objectContaining({ version: 2 }),
      ]),
      drafts: [2],
      decisions: [expect.objectContaining({ version: 1, kind: "published" })],
      used_by: ["builder"],
    });
    expect(got.text).not.toContain(MARKER);
    expect(await send("/nope")).toMatchObject({
      status: 404,
      body: { error: expect.any(String) },
    });
  });

  it("reads one version with its files, 404 unknown and 400 not a number", async () => {
    const { skill } = skills.create({ files: body("demo") });

    expect(await send(`/${skill.id}/versions/1`)).toMatchObject({
      status: 200,
      body: {
        skill: { id: skill.id, name: "demo" },
        version: { version: 1, files: body("demo") },
      },
    });
    for (const path of [`/${skill.id}/versions/9`, "/nope/versions/1"]) {
      expect(await send(path)).toMatchObject({
        status: 404,
        body: { error: expect.any(String) },
      });
    }
    for (const version of ["abc", "0"]) {
      expect(await send(`/${skill.id}/versions/${version}`)).toMatchObject({
        status: 400,
        body: { field: "version" },
      });
    }
  });

  it("needs the page's token on all three routes", async () => {
    const { skill } = skills.create();

    for (const path of ["", `/${skill.id}`, `/${skill.id}/versions/1`]) {
      expect((await send(path)).status).toBe(200);
      expect((await send(path, { token: null })).status).toBe(401);
    }
  });

  it("has no write route", async () => {
    expect((await send("")).status).toBe(200);
    expect((await send("", { method: "POST" })).status).toBe(404);
  });

  it("lists 60 skills with as many queries as 1", async () => {
    const on = app();
    const queries = async () => {
      const prepare = vi.spyOn(Database.prototype, "prepare");
      const listed = await send("", { on });
      const count = prepare.mock.calls.length;
      prepare.mockRestore();
      expect(listed.status).toBe(200);
      return count;
    };
    skills.create({ name: "skill-0" });
    const one = await queries();
    for (let i = 1; i < 60; i++) skills.create({ name: `skill-${i}` });

    expect(one).toBeGreaterThan(0);
    expect(await queries()).toBe(one);
  });

  it("maps a refused write to 400 and a skill in use to 409", async () => {
    const problems = [{ at: "name", problem: "is taken" }];
    const tiny = new Hono();
    mapErrors(tiny);
    tiny.get("/refused", () => {
      throw new SkillRefusedError(problems);
    });
    tiny.get("/in-use", () => {
      throw new SkillInUseError("demo", ["builder"]);
    });

    const refused = await tiny.request("/refused");
    const inUse = await tiny.request("/in-use");

    expect(refused.status).toBe(400);
    expect(await refused.json()).toEqual({
      error: "name: is taken",
      problems,
    });
    expect(inUse.status).toBe(409);
    expect(await inUse.json()).toEqual({
      error: expect.any(String),
      agents: ["builder"],
    });
  });
});
