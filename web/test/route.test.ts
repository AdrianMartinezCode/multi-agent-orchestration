import { describe, expect, it } from "vitest";
import { formatRoute, parseRoute, type Route } from "../src/route.ts";

describe("parseRoute", () => {
  it("opens threads at the root", () => {
    expect(parseRoute("/")).toEqual({ view: "threads", id: null });
  });

  it("reads the view and the id from the path", () => {
    expect(parseRoute("/threads/t-demo-plan")).toEqual({
      view: "threads",
      id: "t-demo-plan",
    });
    expect(parseRoute("/tasks")).toEqual({ view: "tasks", id: null });
    expect(parseRoute("/tasks/abc")).toEqual({ view: "tasks", id: "abc" });
    expect(parseRoute("/agents/lead")).toEqual({ view: "agents", id: "lead" });
  });

  it("reads /workflows and /workflows/:name", () => {
    expect(parseRoute("/workflows")).toEqual({ view: "workflows", id: null });
    expect(parseRoute("/workflows/dev-change")).toEqual({
      view: "workflows",
      id: "dev-change",
    });
  });

  it("maps /db to the database view", () => {
    expect(parseRoute("/db/tasks")).toEqual({ view: "database", id: "tasks" });
    expect(parseRoute("/db")).toEqual({ view: "database", id: null });
  });

  it("falls back to threads for an unknown path", () => {
    expect(parseRoute("/nope/x")).toEqual({ view: "threads", id: null });
  });

  it("decodes the id", () => {
    expect(parseRoute("/threads/a%2Fb")).toEqual({
      view: "threads",
      id: "a/b",
    });
  });
});

describe("formatRoute", () => {
  it("encodes the id", () => {
    expect(formatRoute({ view: "threads", id: "a/b" })).toBe("/threads/a%2Fb");
  });

  it("leaves the id out when there is none", () => {
    expect(formatRoute({ view: "threads", id: null })).toBe("/threads");
    expect(formatRoute({ view: "tasks", id: null })).toBe("/tasks");
    expect(formatRoute({ view: "database", id: null })).toBe("/db");
  });

  it("writes the database view as /db", () => {
    expect(formatRoute({ view: "database", id: "tasks" })).toBe("/db/tasks");
  });

  it("round-trips every view", () => {
    const routes: Route[] = [
      { view: "threads", id: "a/b" },
      { view: "tasks", id: "t_1" },
      { view: "agents", id: null },
      { view: "workflows", id: "dev-change" },
      { view: "workflows", id: null },
      { view: "database", id: "tasks" },
    ];
    for (const r of routes) expect(parseRoute(formatRoute(r))).toEqual(r);
  });
});
