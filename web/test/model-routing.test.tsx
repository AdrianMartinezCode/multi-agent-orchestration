// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AgentDetails } from "../src/components/AgentDetails.tsx";
import { TurnSteps } from "../src/components/TurnSteps.tsx";
import type { CatalogView, AgentDetails as Details } from "../src/wire.ts";

const COOL_UNTIL = Date.parse("2026-12-03T10:05:00Z");

const catalog: CatalogView = {
  providers: [
    { name: "fake", baseURL: "http://x/v1", keySet: true },
    {
      name: "groq",
      baseURL: "http://g/v1",
      keyEnv: "GROQ_API_KEY",
      keySet: false,
    },
  ],
  models: [
    { name: "primary", provider: "fake", model: "primary-429" },
    { name: "backup", provider: "fake", model: "backup" },
    { name: "groq-llama", provider: "groq", model: "llama" },
  ],
  chains: [
    {
      name: "free",
      models: ["primary", "backup", "groq-llama"],
      strategy: "priority",
    },
  ],
  routers: [
    {
      name: "by-task",
      rules: [{ name: "code", when: { match: "bug" }, use: "backup" }],
      default: "free",
    },
  ],
  health: {
    primary: {
      coolUntil: COOL_UNTIL,
      failures: 1,
      lastReason: "rate_limited",
      callsToday: 1,
    },
    backup: { failures: 0, callsToday: 2 },
  },
};

const details = (model: string): Details => ({
  id: "helper",
  workflows: [],
  memory: { dir: "data/memory/helper", role: [], projects: [] },
  definition: {
    frontmatter: {
      id: "helper",
      name: "helper",
      route: "provider",
      runner: "native",
      model,
      canMessage: [],
      bash: [],
      web: false,
    },
    systemPrompt: "Help.",
    memory: "",
    soul: "",
    user: "",
  },
  rules: { facts: [], reaches: [], files: [] },
  sessions: [],
  pending: [],
  live: [],
  approvals: [],
  instances: [],
  turns: [],
});

let model = "free";
beforeEach(() => {
  vi.stubGlobal("fetch", async (path: string) =>
    path === "/api/models"
      ? new Response(JSON.stringify(catalog))
      : new Response(JSON.stringify(details(model))),
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const routing = async () =>
  within(await screen.findByRole("region", { name: "Model routing" }));

describe("model routing in agent details", () => {
  it("shows a chain's models with their health", async () => {
    model = "free";
    render(<AgentDetails id="helper" onClose={() => {}} />);
    const r = await routing();
    await r.findByText(/tries each model in order/);
    const items = r.getAllByRole("listitem").map((li) => li.textContent);
    expect(items[0]).toMatch(
      /^primary fake\/primary-429 · cooling until .* \(rate limited\) · 1 call today$/,
    );
    expect(items[1]).toBe("backup fake/backup · ready · 2 calls today");
    expect(items[2]).toBe("groq-llama groq/llama · key not set");
  });

  it("shows a router's rules and default", async () => {
    model = "by-task";
    render(<AgentDetails id="helper" onClose={() => {}} />);
    const r = await routing();
    expect(await r.findByText(/first matching rule/)).toBeTruthy();
    expect(r.getAllByRole("listitem").map((li) => li.textContent)).toEqual([
      "code: match bug → backup",
      "otherwise → free",
    ]);
  });

  it("says a fixed model has no fallback", async () => {
    model = "backup";
    render(<AgentDetails id="helper" onClose={() => {}} />);
    const r = await routing();
    expect(await r.findByText("Fixed model: no fallback.")).toBeTruthy();
  });
});

describe("TurnSteps with routing", () => {
  it("shows the route, the model that answered and the attempts before it", () => {
    render(
      <TurnSteps
        steps={[
          { kind: "route", router: "by-task", rule: "default", target: "free" },
          {
            kind: "model_call",
            round: 1,
            text: "Hi.",
            model: "backup",
            attempts: [
              {
                model: "primary",
                outcome: "failed",
                reason: "rate_limited",
                status: 429,
                error: "slow down",
              },
              { model: "groq-llama", outcome: "skipped", reason: "cooling" },
              { model: "backup", outcome: "ok", ms: 30 },
            ],
          },
        ]}
      />,
    );
    expect(screen.getByText(/: default → free/).textContent).toBe(
      "router by-task: default → free",
    );
    expect(screen.getByText(/model reply 1/).textContent).toBe(
      "model reply 1 by backup",
    );
    const attempts = within(
      screen.getByRole("list", { name: "Model attempts" }),
    );
    expect(
      attempts.getAllByRole("listitem").map((li) => li.textContent),
    ).toEqual([
      "primary failed (rate limited, 429)",
      "groq-llama skipped (cooling down)",
      "backup answered",
    ]);
    expect(attempts.getByText(/primary failed/).getAttribute("title")).toBe(
      "slow down",
    );
  });
});
