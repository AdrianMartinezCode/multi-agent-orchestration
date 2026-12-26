// The Memory view's pure helpers: address, titles, rows, counts, sorting.
import { describe, expect, it } from "vitest";
import type { MemoryProject } from "../src/memory-types.ts";
import {
  addressRoute,
  claudePath,
  claudeRows,
  findProject,
  isFork,
  latestDate,
  noteCount,
  projectStats,
  projectTitle,
  readAddress,
  sortProjects,
} from "../src/memory-view.ts";
import { formatRoute } from "../src/route.ts";
import { day, myAppClaude, overview, topic } from "./memory-fixtures.ts";

const [myApp, fork, docs] = overview.projects as [
  MemoryProject,
  MemoryProject,
  MemoryProject,
];

describe("readAddress", () => {
  it("opens By project with nothing picked when there is no query", () => {
    expect(readAddress(undefined)).toEqual({
      mode: "project",
      project: null,
      agent: null,
      q: "",
    });
  });

  it("reads by=agent as the By agent mode", () => {
    expect(readAddress({ by: "agent" }).mode).toBe("agent");
  });

  it("reads a project key", () => {
    expect(readAddress({ project: "my-app" })).toEqual({
      mode: "project",
      project: "my-app",
      agent: null,
      q: "",
    });
  });

  it("reads an agent id as By agent without by=agent", () => {
    expect(readAddress({ agent: "builder" })).toEqual({
      mode: "agent",
      project: null,
      agent: "builder",
      q: "",
    });
  });

  it("reads q as it is", () => {
    expect(readAddress({ q: " pnpm  x" }).q).toBe(" pnpm  x");
  });
});

describe("addressRoute", () => {
  it("writes the plain page for By project with nothing picked", () => {
    const r = addressRoute({ mode: "project" });
    expect(r).toEqual({ view: "memory", id: null });
    expect("query" in r).toBe(false);
    expect(formatRoute(r)).toBe("/memory");
  });

  it("writes by=agent for By agent with nothing picked", () => {
    expect(formatRoute(addressRoute({ mode: "agent" }))).toBe(
      "/memory?by=agent",
    );
  });

  it("writes the picked project", () => {
    expect(addressRoute({ mode: "project", project: "my-app" })).toEqual({
      view: "memory",
      id: null,
      query: { project: "my-app" },
    });
  });

  it("writes the picked agent without by", () => {
    expect(addressRoute({ mode: "agent", agent: "builder" }).query).toEqual({
      agent: "builder",
    });
  });

  it("appends q last, only when it is not empty", () => {
    expect(
      formatRoute(addressRoute({ mode: "agent", agent: "builder", q: "pnpm" })),
    ).toBe("/memory?agent=builder&q=pnpm");
    expect(formatRoute(addressRoute({ mode: "project", q: "" }))).toBe(
      "/memory",
    );
  });
});

describe("claudePath", () => {
  it("prefixes a bare folder name", () => {
    expect(claudePath("-home-me-my-app")).toBe(
      "~/.claude/projects/-home-me-my-app/memory",
    );
  });

  it("keeps a full path as it is", () => {
    const p = "/home/me/.claude/projects/-home-me-my-app/memory";
    expect(claudePath(p)).toBe(p);
    expect(claudePath("~/.claude/projects/x/memory")).toBe(
      "~/.claude/projects/x/memory",
    );
  });
});

describe("isFork", () => {
  it("is true for a key that ends in a dash and six or more hex chars", () => {
    expect(isFork("my-app-3a2623")).toBe(true);
    expect(isFork("my-app-3a2623ff")).toBe(true);
  });

  it("is false for a plain key, a short suffix or a non-hex suffix", () => {
    expect(isFork("my-app")).toBe(false);
    expect(isFork("my-app-3a26")).toBe(false);
    expect(isFork("my-app-zzzzzz")).toBe(false);
  });
});

describe("projectTitle", () => {
  it("is the last folder of the path, ignoring a trailing slash", () => {
    expect(
      projectTitle({ key: "my-app-3a2623", path: "/home/me/forks/my-app" }),
    ).toBe("my-app");
    expect(projectTitle({ key: "k", path: "/home/me/forks/my-app/" })).toBe(
      "my-app",
    );
  });

  it("is the key without its hash suffix when the path is not known", () => {
    expect(projectTitle({ key: "my-app-3a2623", path: null })).toBe("my-app");
    expect(projectTitle({ key: "docs-site", path: null })).toBe("docs-site");
  });
});

describe("findProject", () => {
  it("finds a repo by a saved path link once its key is no longer shared", () => {
    const docsRepo = { key: "docs-site", path: null };
    const only = { key: "my-app", path: "/home/me/work/my-app" };
    expect(findProject([docsRepo, only], "/home/me/work/my-app")).toBe(only);
  });
});

describe("claudeRows", () => {
  it("is empty without Claude memory", () => {
    expect(claudeRows(null)).toEqual([]);
  });

  it("makes one row per note with the index title and hook, newest first", () => {
    const rows = claudeRows(myAppClaude);
    expect(rows.map((r) => r.file)).toEqual([
      "small-prs.md",
      "release.md",
      "role.md",
      "dashboards.md",
    ]);
    expect(rows[0]).toEqual({
      file: "small-prs.md",
      title: "Small PRs",
      hook: "Keep PRs under 300 lines",
      type: "feedback",
      body: "Split changes into small PRs.",
      modified: day(14),
    });
  });

  it("falls back to the note's name and description without an index entry", () => {
    const rows = claudeRows({ ...myAppClaude, index: [] });
    expect(rows[0]).toMatchObject({ title: "small-prs", hook: "PR size" });
  });

  it("puts a note without a date last", () => {
    const [a, b] = myAppClaude.notes as [
      (typeof myAppClaude.notes)[number],
      (typeof myAppClaude.notes)[number],
    ];
    const rows = claudeRows({
      ...myAppClaude,
      notes: [{ ...a, modified: null }, b],
    });
    expect(rows.map((r) => r.file)).toEqual([b.file, a.file]);
  });
});

describe("latestDate", () => {
  it("is the newest date, skipping empty ones", () => {
    expect(latestDate([day(3), null, day(9), undefined, day(5)])).toBe(day(9));
  });

  it("is null when there is no date", () => {
    expect(latestDate([])).toBeNull();
    expect(latestDate([null, undefined])).toBeNull();
  });
});

describe("projectStats", () => {
  it("counts agents, agent notes, Claude notes and the newest date", () => {
    expect(projectStats(myApp)).toEqual({
      agents: 2,
      agentNotes: 11,
      claudeNotes: 4,
      notes: 15,
      latest: day(14),
    });
  });

  it("has no Claude notes when claude is null, and counts none for no agents", () => {
    expect(projectStats(fork)).toMatchObject({
      agents: 1,
      claudeNotes: 0,
      notes: 3,
      latest: day(15),
    });
    expect(projectStats(docs)).toMatchObject({
      agents: 0,
      agentNotes: 0,
      notes: 2,
      latest: day(1),
    });
  });
});

describe("noteCount", () => {
  it("adds role notes, every project's agent notes and Claude notes", () => {
    expect(noteCount(overview)).toBe(20);
    expect(
      noteCount({
        ...overview,
        roles: [
          { agent: "builder", topics: [topic({ notes: ["a", "b", "c"] })] },
        ],
      }),
    ).toBe(23);
  });

  it("is 0 for an empty overview", () => {
    expect(
      noteCount({ root: "", claudeDir: "", projects: [], roles: [] }),
    ).toBe(0);
  });
});

describe("sortProjects", () => {
  const keys = (ps: MemoryProject[]) => ps.map((p) => p.key);

  it("sorts recent by the newest date, no date last", () => {
    const none: MemoryProject = {
      key: "none",
      path: null,
      agents: [],
      claude: null,
    };
    expect(keys(sortProjects([none, myApp, docs, fork], "recent"))).toEqual([
      "my-app-3a2623",
      "my-app",
      "docs-site",
      "none",
    ]);
  });

  it("sorts by title, ties in input order", () => {
    expect(keys(sortProjects([myApp, fork, docs], "name"))).toEqual([
      "docs-site",
      "my-app",
      "my-app-3a2623",
    ]);
  });

  it("sorts by note count, most first", () => {
    expect(keys(sortProjects([docs, fork, myApp], "notes"))).toEqual([
      "my-app",
      "my-app-3a2623",
      "docs-site",
    ]);
  });

  it("returns a new array and leaves the input alone", () => {
    const input = [docs, fork, myApp];
    const out = sortProjects(input, "notes");
    expect(out).not.toBe(input);
    expect(keys(input)).toEqual(["docs-site", "my-app-3a2623", "my-app"]);
  });
});
