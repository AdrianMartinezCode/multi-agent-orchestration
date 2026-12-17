// Shared fixtures of the Memory view tests: a `GET /api/memory` body and the agent cards.
import type {
  ClaudeMemory,
  MemoryOverview,
  MemoryTopicView,
} from "../src/memory-types.ts";
import type { AgentCard } from "../src/wire.ts";

/** Dates are noon UTC so every time zone shows the same day. */
export const day = (n: number, month = 12) =>
  `2026-${String(month).padStart(2, "0")}-${String(n).padStart(2, "0")}T12:00:00.000Z`;

/** "Dec 14, 2026" and "Dec 14", built the way the view builds them. */
export const full = (iso: string) =>
  new Date(iso).toLocaleDateString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
export const short = (iso: string) =>
  new Date(iso).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
  });

export const topic = (over: Partial<MemoryTopicView>): MemoryTopicView => ({
  name: "t",
  description: "",
  always: false,
  modified: day(1),
  readOnly: false,
  notes: [],
  ...over,
});

const note = (
  file: string,
  type: "user" | "feedback" | "project" | "reference",
  description: string,
  body: string,
  modified: string | null,
) => ({
  file,
  name: file.replace(/\.md$/, ""),
  description,
  type,
  body,
  modified,
});

/** Four Claude notes of `my-app`, newest first: small-prs, release, role, dashboards. */
export const myAppClaude: ClaudeMemory = {
  project: "/home/me/work/my-app",
  dir: "-home-me-work-my-app",
  exists: true,
  index: [
    {
      title: "Who I am",
      file: "role.md",
      hook: "Senior engineer, terse answers",
    },
    {
      title: "Small PRs",
      file: "small-prs.md",
      hook: "Keep PRs under 300 lines",
    },
    {
      title: "Release freeze",
      file: "release.md",
      hook: "Freeze starts on Thursday",
    },
    {
      title: "Dashboards",
      file: "dashboards.md",
      hook: "Where the graphs are",
    },
  ],
  notes: [
    note(
      "role.md",
      "user",
      "About the user",
      "Senior engineer, prefers terse answers.",
      day(10),
    ),
    note(
      "small-prs.md",
      "feedback",
      "PR size",
      "Split changes into small PRs.",
      day(14),
    ),
    note(
      "release.md",
      "project",
      "Release",
      "The freeze starts on Thursday.",
      day(12),
    ),
    note(
      "dashboards.md",
      "reference",
      "Graphs",
      "Grafana lives at the usual place.",
      day(8),
    ),
  ],
};

/** 20 notes: my-app 11 + 4, the fork 3, docs-site 0 + 2; no role notes. */
export const overview: MemoryOverview = {
  root: "/srv/data/memory",
  claudeDir: "/home/me/.claude/projects",
  roles: [],
  projects: [
    {
      key: "my-app",
      path: "/home/me/work/my-app",
      agents: [
        {
          agent: "builder",
          key: "my-app",
          topics: [
            topic({
              name: "testing",
              description: "How tests run here",
              always: true,
              notes: ["use pnpm", "run vitest"],
              modified: day(14),
            }),
            topic({
              name: "build",
              description: "How to build",
              notes: ["tsc first", "lint after", "no watch"],
              modified: day(13),
            }),
          ],
        },
        {
          agent: "reviewer",
          key: "my-app",
          topics: [
            topic({
              name: "checklist",
              description: "What to check",
              notes: ["tests", "naming", "size", "docs"],
              modified: day(11),
            }),
            topic({
              name: "legacy",
              description: "Old notes",
              readOnly: true,
              notes: ["old one", "old two"],
              modified: day(5),
            }),
          ],
        },
      ],
      claude: myAppClaude,
    },
    {
      key: "my-app-3a2623",
      path: "/home/me/forks/my-app",
      agents: [
        {
          agent: "builder",
          key: "my-app-3a2623",
          topics: [
            topic({
              name: "deploy",
              description: "Fork deploys",
              notes: ["staging", "then prod", "tag it"],
              modified: day(15),
            }),
          ],
        },
      ],
      claude: null,
    },
    {
      key: "docs-site",
      path: "/home/me/work/docs-site",
      agents: [],
      claude: {
        project: "/home/me/work/docs-site",
        dir: "-home-me-work-docs-site",
        exists: true,
        index: [
          { title: "Style guide", file: "style.md", hook: "Plain words" },
        ],
        notes: [
          note("style.md", "reference", "Style", "Write plain words.", day(1)),
          note(
            "deploy.md",
            "project",
            "Deploys",
            "Deploys go through CI.",
            day(28, 11),
          ),
        ],
      },
    },
  ],
};

export const agents: AgentCard[] = [
  {
    id: "builder",
    team: "dev",
    teamRole: "member",
    state: "idle",
    pending: 0,
    queued: 0,
  },
  { id: "reviewer", state: "idle", pending: 0, queued: 0 },
  {
    id: "lead",
    team: "dev",
    teamRole: "lead",
    state: "idle",
    pending: 0,
    queued: 0,
  },
];
