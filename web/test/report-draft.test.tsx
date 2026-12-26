// @vitest-environment jsdom
// What was typed in "Report behaviour" outlives the drawer it was typed in.
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AgentEvals } from "../src/components/evals/AgentEvals.tsx";
import { DraftsContext, draftStore } from "../src/hooks/useDraft.ts";

beforeEach(() => {
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    const sent = {
      report: { id: "rp_1", investigation_task: null },
      outcome: "opened",
    };
    const data =
      init?.method === "POST"
        ? sent
        : url.startsWith("/api/evals/scorecards")
          ? { scorecards: [], errors: [] }
          : { reports: [], runs: [], suites: [] };
    return new Response(JSON.stringify(data));
  });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const settle = () =>
  act(() => new Promise<void>((r) => setTimeout(r, 20)));
/** The agent drawer's Evals tab, over the page's one store of drafts. */
const host = async (drafts: ReturnType<typeof draftStore>) => {
  const view = render(
    <DraftsContext.Provider value={drafts}>
      <AgentEvals target="builder" name="builder" />
    </DraftsContext.Provider>,
  );
  await settle();
  return view;
};
const trigger = () =>
  screen.getByRole("button", { name: "Report behaviour" });
const field = (label: string) =>
  screen.getByLabelText(label) as HTMLTextAreaElement;
const fill = () => {
  fireEvent.click(trigger());
  fireEvent.click(screen.getByRole("radio", { name: "Regression" }));
  fireEvent.change(field("What happened"), {
    target: { value: "It skipped the tests" },
  });
  fireEvent.change(field("Expected (optional)"), {
    target: { value: "It runs them" },
  });
};

describe("the Report behaviour draft", () => {
  it("opens again with what was typed, without taking focus", async () => {
    const drafts = draftStore();
    const first = await host(drafts);
    fill();
    first.unmount();
    await host(drafts);
    const form = screen.queryByRole("form", { name: "Report behaviour" });
    expect(form).not.toBeNull();
    expect(field("What happened").value).toBe("It skipped the tests");
    expect(field("Expected (optional)").value).toBe("It runs them");
    expect(
      (screen.getByRole("radio", { name: "Regression" }) as HTMLInputElement)
        .checked,
    ).toBe(true);
    expect(form?.contains(document.activeElement)).toBe(false);
  });

  it("forgets the text once it is sent, not before", async () => {
    const drafts = draftStore();
    const first = await host(drafts);
    fill();
    first.unmount();
    const second = await host(drafts);
    // The unsent text came back; sending it is what clears it.
    expect(screen.queryByLabelText("What happened")).not.toBeNull();
    await act(async () =>
      fireEvent.click(
        screen.getByRole("button", { name: "Send and investigate" }),
      ),
    );
    await settle();
    second.unmount();
    await host(drafts);
    if (!screen.queryByLabelText("What happened")) fireEvent.click(trigger());
    expect(field("What happened").value).toBe("");
    expect(field("Expected (optional)").value).toBe("");
  });
});
