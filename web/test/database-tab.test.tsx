// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DatabaseTab } from "../src/components/DatabaseTab.tsx";

let calls: string[];

beforeEach(() => {
  calls = [];
  vi.stubGlobal("fetch", async (path: string, init?: RequestInit) => {
    calls.push(`${init?.method ?? "GET"} ${path}`);
    const json = (d: unknown) => new Response(JSON.stringify(d));
    if (path === "/api/db") {
      return json([
        { name: "messages", rows: 3 },
        { name: "audit", rows: 1 },
        { name: "tasks", rows: 1 },
      ]);
    }
    if (path === "/api/db/messages?limit=50") {
      return json({
        table: "messages",
        rows: [
          { _rowid: 3, id: "m3", body: "short", last_error: null },
          { _rowid: 2, id: "m2", body: "x".repeat(200) },
        ],
        next: 2,
      });
    }
    if (path === "/api/db/messages?limit=50&before=2") {
      return json({
        table: "messages",
        rows: [{ _rowid: 1, id: "m1", body: "first" }],
        next: null,
      });
    }
    if (path === "/api/db/audit?limit=50") {
      return json({
        table: "audit",
        rows: [{ _rowid: 1, args_json: { to: "writer" } }],
        next: null,
      });
    }
    if (path === "/api/db/tasks?limit=50") {
      return json({
        table: "tasks",
        rows: [{ _rowid: 1, id: "t_1" }],
        next: null,
      });
    }
    return new Response(JSON.stringify({ error: "nope" }), { status: 404 });
  });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

// The page keeps the table in the address; here a state stands in for it.
function Routed() {
  const [table, setTable] = useState<string | null>(null);
  return <DatabaseTab table={table} onTable={setTable} />;
}

describe("DatabaseTab", () => {
  it("shows a table, folds long cells, pages to older rows and switches tables", async () => {
    render(<Routed />);
    expect(await screen.findByText("short")).toBeTruthy();
    expect(screen.getAllByText("null")).toHaveLength(2); // a null value and a missing column
    expect(screen.getByText(/^x{80}…$/)).toBeTruthy(); // folded
    await act(async () => fireEvent.click(screen.getByText("Older rows")));
    expect(await screen.findByText("first")).toBeTruthy();
    expect(screen.queryByText("Older rows")).toBeNull();

    await act(async () =>
      fireEvent.click(screen.getByRole("button", { name: /^audit/ })),
    );
    expect(
      await screen.findByText(/"to": "writer"/, { selector: "summary" }),
    ).toBeTruthy();
    expect(calls).toContain("GET /api/db/audit?limit=50");
    expect(calls.every((c) => c.startsWith("GET "))).toBe(true);
    expect(screen.queryByRole("textbox")).toBeNull(); // nothing to edit
  });

  it("asks for the older page once when Older rows is double-clicked", async () => {
    const answer = fetch;
    let asked = 0;
    let release = () => {};
    const held = new Promise<void>((done) => {
      release = done;
    });
    vi.stubGlobal("fetch", async (path: string, init?: RequestInit) => {
      if (path.includes("before=")) {
        asked++;
        await held;
      }
      return answer(path, init);
    });
    render(<Routed />);
    await screen.findByText("short");
    const button = screen.getByText("Older rows");
    await act(async () => fireEvent.click(button));
    await act(async () => fireEvent.click(button));
    await act(async () => release());
    expect(await screen.findAllByText("first")).toHaveLength(1);
    expect(asked).toBe(1);
  });

  it("titles the detail with the table name as a level 2 heading", async () => {
    render(<Routed />);
    await screen.findByText("short");
    expect(
      screen.getByRole("heading", { level: 2, name: "messages" }),
    ).toBeTruthy();
  });

  it("keeps the last opened table pressed when the address drops it", async () => {
    const noop = () => {};
    const view = (table: string | null) => (
      <DatabaseTab table={table} onTable={noop} />
    );
    const { rerender } = render(view("tasks"));
    const tasks = () => screen.findByRole("button", { name: /^tasks/ });
    expect((await tasks()).getAttribute("aria-pressed")).toBe("true");
    rerender(view(null));
    expect((await tasks()).getAttribute("aria-pressed")).toBe("true");
    expect(
      screen
        .getByRole("button", { name: /^messages/ })
        .getAttribute("aria-pressed"),
    ).toBe("false");
  });
});
