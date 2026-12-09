// The typed client for the workflows read API.
import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError, api } from "../src/api.ts";
import type {
  WorkflowDetail,
  WorkflowListing,
  WorkflowRow,
  WorkflowStep,
} from "../src/wire.ts";

const row: WorkflowRow = {
  name: "dev-change",
  owner: "shared",
  description: "dev-change workflow",
  files: 6,
  subWorkflows: 1,
  attachedBy: ["agent:builder", "team:dev"],
  errors: [],
  runs: 7,
  running: 2,
};
const step: WorkflowStep = { id: "spec", order: 1, title: "Write the spec" };
const listing: WorkflowListing = {
  workflows: [row],
  errors: [],
  unresolved: [{ by: "agent:builder", name: "ghost" }],
};
const { runs: _runs, running: _running, ...listed } = row;
const detail: WorkflowDetail = {
  ...listed,
  dir: "/root/workflows/dev-change",
  body: "Body.",
  steps: [step],
  runs: [],
};

const reply = (status: number, body: unknown) =>
  vi.fn(
    async (_path: string, _init?: RequestInit) =>
      new Response(JSON.stringify(body), { status }),
  );

afterEach(() => vi.unstubAllGlobals());

describe("api.workflows", () => {
  it("fetches /api/workflows and returns the listing", async () => {
    const fetch = reply(200, listing);
    vi.stubGlobal("fetch", fetch);
    expect(await api.workflows()).toEqual(listing);
    expect(fetch.mock.calls[0]?.[0]).toBe("/api/workflows");
  });
});

describe("api.workflow", () => {
  it("fetches the workflow by its encoded name", async () => {
    const fetch = reply(200, detail);
    vi.stubGlobal("fetch", fetch);
    expect(await api.workflow("dev change/x")).toEqual(detail);
    expect(fetch.mock.calls[0]?.[0]).toBe(
      `/api/workflows/${encodeURIComponent("dev change/x")}`,
    );
  });

  it("rejects with the server's message on a 404", async () => {
    vi.stubGlobal("fetch", reply(404, { error: "no workflow 'nope'" }));
    const failure = await api.workflow("nope").catch((e: unknown) => e);
    expect(failure).toBeInstanceOf(ApiError);
    expect((failure as ApiError).message).toBe("no workflow 'nope'");
  });
});
