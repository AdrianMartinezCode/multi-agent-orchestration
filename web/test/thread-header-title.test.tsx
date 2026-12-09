// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { ThreadHeader } from "../src/components/ThreadHeader.tsx";

afterEach(cleanup);

const header = (title: string) => (
  <ThreadHeader
    thread="t1"
    title={title}
    agents={[]}
    railOpen={false}
    onRail={() => {}}
    flowOpen={false}
    onFlow={() => {}}
  />
);

const LONG =
  "Survey the durable queue designs used by agent frameworks and compare their retry and lease handling in detail";

describe("ThreadHeader title", () => {
  it("clamps a long title and lets the human expand it to read it all", () => {
    render(header(LONG));
    const h = screen.getByRole("heading", { level: 2 });
    expect(h.textContent).toBe(LONG);
    expect(h.className).toContain("clamped");
    expect(h.getAttribute("title")).toBe(LONG);
    const more = screen.getByRole("button", { name: "Show full title" });
    expect(more.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(more);
    expect(h.className).not.toContain("clamped");
    const less = screen.getByRole("button", { name: "Show less" });
    expect(less.getAttribute("aria-expanded")).toBe("true");
  });

  it("shows a short title as it is, with no toggle", () => {
    render(header("Build it"));
    expect(screen.queryByRole("button", { name: /full title/ })).toBeNull();
    expect(screen.getByRole("heading", { level: 2 }).className).not.toContain(
      "clamped",
    );
  });
});
