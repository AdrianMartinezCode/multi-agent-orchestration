// @vitest-environment jsdom
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { Markdown } from "../src/components/Markdown.tsx";

afterEach(cleanup);

const view = (text: string) => render(<Markdown text={text} />).container;

describe("Markdown", () => {
  it("renders headings, lists, tables, code and links as elements", () => {
    const box = view(
      [
        "# Plan",
        "",
        "- one",
        "- **two**",
        "",
        "| a | b |",
        "| - | - |",
        "| 1 | 2 |",
        "",
        "```ts",
        "const x = 1;",
        "```",
        "",
        "See [docs](https://example.com/docs) and `code`.",
      ].join("\n"),
    );
    expect(box.querySelector("h1")?.textContent).toBe("Plan");
    expect([...box.querySelectorAll("li")].map((li) => li.textContent)).toEqual(
      ["one", "two"],
    );
    expect(box.querySelector("strong")?.textContent).toBe("two");
    expect(box.querySelectorAll("td")).toHaveLength(2);
    expect(box.querySelector("pre code")?.textContent).toBe("const x = 1;\n");
    const link = box.querySelector("a");
    expect(link?.getAttribute("href")).toBe("https://example.com/docs");
    expect(link?.getAttribute("target")).toBe("_blank");
    expect(link?.getAttribute("rel")).toBe("noreferrer noopener");
  });

  it("shows raw HTML as text and creates no script, image or handler", () => {
    const box = view(
      'Hi <script>alert(1)</script> <img src=x onerror="alert(2)"> <b>bold</b>',
    );
    expect(box.querySelector("script, img, b")).toBeNull();
    expect(box.textContent).toContain("<script>alert(1)</script>");
    expect(box.textContent).toContain('<img src=x onerror="alert(2)">');
    expect(box.innerHTML).not.toMatch(/<[^>]+\sonerror=/i);
    expect(box.textContent).toContain("<b>bold</b>");
  });

  it("does not make javascript: or data: URLs into links", () => {
    const box = view(
      "[click](javascript:alert(1)) [data](data:text/html,hi) [ok](https://a.example)",
    );
    const links = [...box.querySelectorAll("a")];
    expect(links.map((a) => a.getAttribute("href"))).toEqual([
      "https://a.example",
    ]);
    expect(box.textContent).toContain("click");
  });

  it("does not load images", () => {
    const box = view("![chart](https://example.com/c.png)");
    expect(box.querySelector("img")).toBeNull();
    expect(box.textContent).toBe("[image: chart https://example.com/c.png]");
  });
});
