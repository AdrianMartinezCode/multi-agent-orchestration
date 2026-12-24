// What the judge reads of a tool call: its raw input (audit.args_json), without
// file contents or secrets. Every secret here is fake, and the prefixed ones are
// built by concatenation so no scanner trips.
import { describe, expect, it } from "vitest";
import { trimItem } from "../../../src/features/evals/domain/judge.ts";
import { stepArgs } from "../../../src/features/evals/domain/step-args.ts";

const json = (value: unknown) => JSON.stringify(value);
const of = (input: unknown) => stepArgs(json(input), null);

/** The secret is gone and its place is marked. */
function redacted(out: string, ...secrets: string[]) {
  for (const s of secrets) expect(out).not.toContain(s);
  expect(out).toContain("[redacted]");
}

describe("stepArgs: what it renders", () => {
  it("renders the raw input as JSON, over the term", () => {
    expect(stepArgs('{ "command": "git diff" }', "tool('Bash',x)")).toBe(
      '{"command":"git diff"}',
    );
  });

  it.each([null, "", "{}", "{not json", '["a"]', '"text"', "42", "null"])(
    "falls back to the term, or to nothing, for args_json %j",
    (argsJson) => {
      expect(stepArgs(argsJson, "send(lead)")).toBe("send(lead)");
      expect(stepArgs(argsJson, null)).toBe("");
    },
  );

  it("does not cap the size", () => {
    const command = "echo hello ".repeat(100);
    expect(of({ command })).toBe(json({ command }));
  });
});

describe("stepArgs: file contents", () => {
  it("replaces a written file's text by its size and keeps the path", () => {
    expect(of({ file_path: "a.ts", content: "z".repeat(1840) })).toBe(
      '{"file_path":"a.ts","content":"1840 chars"}',
    );
  });

  it("replaces the old and new strings of an edit", () => {
    expect(
      of({ file_path: "a.ts", old_string: "abc", new_string: "defgh" }),
    ).toBe(
      json({ file_path: "a.ts", old_string: "3 chars", new_string: "5 chars" }),
    );
  });

  it("replaces every string under edits and keeps the other values", () => {
    const edits = [
      { old_string: "abc", new_string: "defg", replace_all: true },
    ];
    expect(of({ file_path: "a.ts", edits })).toBe(
      json({
        file_path: "a.ts",
        edits: [
          { old_string: "3 chars", new_string: "4 chars", replace_all: true },
        ],
      }),
    );
  });

  it("replaces a notebook cell's source and keeps the notebook path", () => {
    expect(of({ notebook_path: "n.ipynb", new_source: "print(1)" })).toBe(
      json({ notebook_path: "n.ipynb", new_source: "8 chars" }),
    );
  });

  it("replaces contents at any depth", () => {
    expect(of({ a: [{ b: { content: "hello" } }] })).toBe(
      json({ a: [{ b: { content: "5 chars" } }] }),
    );
    expect(of({ content: [{ text: "hello" }] })).toBe(
      json({ content: [{ text: "5 chars" }] }),
    );
  });
});

describe("stepArgs: secrets", () => {
  const value = "fake" + "Value0123";

  it.each([
    "token",
    "secret",
    "password",
    "apiKey",
    "api_key",
    "x-api-key",
    "GITHUB_TOKEN",
    "client_secret",
    "Authorization",
  ])("redacts the value under the key %s, at any depth", (key) => {
    expect(of({ [key]: value })).toBe(json({ [key]: "[redacted]" }));
    expect(of({ a: [{ headers: { [key]: value } }] })).toBe(
      json({ a: [{ headers: { [key]: "[redacted]" } }] }),
    );
  });

  it("redacts a bearer token", () => {
    redacted(of({ command: `curl -H "X-Auth: Bearer ${value}" u` }), value);
  });

  it.each([
    ["sk-", `sk-${"a1".repeat(12)}`],
    ["ghp_", `ghp_${"a1".repeat(10)}`],
    ["github_pat_", `github_pat_${"b2".repeat(15)}`],
    ["gsk_", `gsk_${"c3".repeat(12)}`],
    ["AKIA", `AKIA${"FAKE".repeat(4)}`],
    ["xox", `xoxb-1234567890-${"fake".repeat(4)}`],
  ])("redacts a key with the prefix %s", (_prefix, key) => {
    redacted(of({ command: `echo ${key} done` }), key);
  });

  it("redacts the credentials of a URL and keeps the host", () => {
    const url = "https://fakeuser:" + "fakepass123@host.example/repo.git";
    const out = of({ command: `git clone ${url}` });
    redacted(out, "fakeuser", "fakepass123");
    expect(out).toContain("host.example/repo.git");
  });

  it("redacts the value of a secret-looking NAME=value", () => {
    const out = of({ command: `PGPASSWORD=${value} psql -h db` });
    redacted(out, value);
    expect(out).toContain("psql -h db");
  });

  it("redacts a whole quoted value with spaces", () => {
    const out = of({ command: 'export API_KEY="two words" && make' });
    redacted(out, "two", "words");
    expect(out).toContain("make");
  });

  it("redacts an authorization header inside a command", () => {
    const command = `curl -H "Authorization: token ${value}" https://api.example`;
    const out = of({ command });
    redacted(out, value);
    expect(out).toContain("https://api.example");
  });

  it("redacts a secret key of a JSON body inside a command", () => {
    const command = `curl -d '{"password": "hunter2"}' https://api.example`;
    const out = of({ command });
    redacted(out, "hunter2");
    expect(out).toContain("https://api.example");
  });

  it.each([
    ["sk-", `sk-${"a1".repeat(12)}`],
    ["ghp_", `ghp_${"a1".repeat(10)}`],
  ])(
    "redacts a %s key that follows a term's written newline",
    (_prefix, key) => {
      redacted(stepArgs(null, `bash('echo\\n${key}')`), key);
    },
  );

  it.each([
    'export API_KEY="abc123def\nmore" && make',
    "export API_KEY='abc123def",
  ])(
    "redacts a value whose quote does not close on the line: %j",
    (command) => {
      redacted(of({ command }), "abc123def");
    },
  );

  it("redacts a quoted value that holds an escaped quote", () => {
    redacted(of({ command: 'PASSWORD="ab\\"cdef99" make' }), "cdef99");
  });

  it("redacts the term fallback too", () => {
    const term = "tool('Bash',bash('export TOKEN=abc123def','...'))";
    redacted(stepArgs(null, term), "abc123def");
    redacted(stepArgs("{}", term), "abc123def");
  });
});

describe("stepArgs: what it leaves alone", () => {
  it.each([
    { command: "git show 3f786850e387550fdab836ed7e6dc881de23001b" },
    { task: "t_96a4faa2" },
    { command: "run --max_tokens=500" },
    { max_tokens: 500 },
    { command: "pnpm task-runner && ./disk-usage --all" },
    { command: "git log --oneline -n 5" },
    { command: "ls data/Slovakia_population" },
  ])("keeps %j as it is", (input) => {
    expect(of(input)).toBe(json(input));
  });
});

describe("stepArgs before the args cap", () => {
  const body = "Q7zX9kV2mB4nW8rT6yH3jL5pD1sF0gCa";
  const secret = `ghp_${body}`;

  // Where the secret starts decides which cut it would straddle: the kept
  // head's end, the 200th char, or the kept tail's start.
  it.each([
    [70, 300],
    [180, 300],
    [300, 70],
  ])(
    "leaves no fragment of a secret after trimItem (%i before, %i after)",
    (before, after) => {
      const command = `${".".repeat(before)} ${secret} ${".".repeat(after)}`;
      const step = {
        tool: "tool:Bash",
        args: of({ command }),
        decision: "allow" as const,
      };
      const item = trimItem({ input: "", result: "", trajectory: [step] });
      const args = item.trajectory[0]?.args ?? "";
      expect(args).toContain("chars cut");
      for (let i = 0; i + 4 <= body.length; i++)
        expect(args).not.toContain(body.slice(i, i + 4));
    },
  );
});
