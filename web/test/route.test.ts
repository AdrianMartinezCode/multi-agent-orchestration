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

  it("reads the gate's tab and its third part", () => {
    expect(parseRoute("/gate")).toEqual({ view: "gate", id: null });
    expect(parseRoute("/gate/decisions/12", "?node=7")).toEqual({
      view: "gate",
      id: "decisions",
      sub: "12",
      query: { node: "7" },
    });
    expect(parseRoute("/gate/rules/agent%3Abuilder")).toEqual({
      view: "gate",
      id: "rules",
      sub: "agent:builder",
    });
  });

  it("writes the gate's address back", () => {
    const r: Route = { view: "gate", id: "rules", sub: "agent:builder" };
    expect(formatRoute(r)).toBe("/gate/rules/agent%3Abuilder");
    expect(parseRoute(formatRoute(r))).toEqual(r);
  });

  it("reads /metrics", () => {
    expect(parseRoute("/metrics")).toEqual({ view: "metrics", id: null });
  });

  it("reads /memory with its query", () => {
    expect(parseRoute("/memory")).toEqual({ view: "memory", id: null });
    expect(parseRoute("/memory", "?project=my-app")).toEqual({
      view: "memory",
      id: null,
      query: { project: "my-app" },
    });
  });

  it("reads the query string into query", () => {
    expect(parseRoute("/metrics", "?scope=agent%3Abuilder&since=7d")).toEqual({
      view: "metrics",
      id: null,
      query: { scope: "agent:builder", since: "7d" },
    });
  });

  it("leaves query out when there is no query string", () => {
    expect(parseRoute("/metrics", "")).toEqual({ view: "metrics", id: null });
    expect("query" in parseRoute("/metrics", "")).toBe(false);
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

  it("writes /metrics, with the query string when there is one", () => {
    expect(formatRoute({ view: "metrics", id: null })).toBe("/metrics");
    expect(
      formatRoute({
        view: "metrics",
        id: null,
        query: { scope: "thread:t1", since: "7d" },
      }),
    ).toBe("/metrics?scope=thread%3At1&since=7d");
    expect(formatRoute({ view: "metrics", id: null, query: {} })).toBe(
      "/metrics",
    );
  });

  it("round-trips a route with a query", () => {
    const r: Route = {
      view: "metrics",
      id: null,
      query: { scope: "agent:builder", since: "30d" },
    };
    const [path = "", search = ""] = formatRoute(r).split("?");
    expect(parseRoute(path, search ? `?${search}` : "")).toEqual(r);
  });

  it("writes /memory, with its query when there is one", () => {
    expect(formatRoute({ view: "memory", id: null })).toBe("/memory");
    expect(
      formatRoute({ view: "memory", id: null, query: { project: "my-app" } }),
    ).toBe("/memory?project=my-app");
  });

  it("round-trips every view", () => {
    const routes: Route[] = [
      { view: "threads", id: "a/b" },
      { view: "tasks", id: "t_1" },
      { view: "agents", id: null },
      { view: "workflows", id: "dev-change" },
      { view: "workflows", id: null },
      { view: "database", id: "tasks" },
      { view: "metrics", id: null },
    ];
    for (const r of routes) expect(parseRoute(formatRoute(r))).toEqual(r);
  });

  it("writes /plugins and /plugins/<registered id>", () => {
    expect(formatRoute({ view: "plugins", id: null })).toBe("/plugins");
    expect(formatRoute({ view: "plugins", id: "faulty" })).toBe(
      "/plugins/faulty",
    );
    expect(parseRoute("/plugins/video")).toEqual({
      view: "plugins",
      id: "video",
    });
    expect(parseRoute("/plugins")).toEqual({ view: "plugins", id: null });
  });

  it("round-trips the memory view with and without a query", () => {
    for (const r of [
      { view: "memory", id: null },
      { view: "memory", id: null, query: { project: "my-app" } },
    ] as Route[]) {
      const [path = "", search = ""] = formatRoute(r).split("?");
      expect(parseRoute(path, search ? `?${search}` : "")).toEqual(r);
    }
  });
});
