#!/usr/bin/env node
// A slow stand-in for `claude -p` for page demos (ADR 0061): `serve
// --claude-bin scripts/demo-claude.mjs` makes every Claude agent turn take
// about 12 s of scripted tool calls, a subagent and a reply, through the real
// gate and runner, so the page's live states can be seen without a model.
// It reuses the runner tests' fake CLI with this script.
process.env.FAKE_CLAUDE ??= JSON.stringify({
  steps: [
    { gate: { tool: "Read", input: { file_path: "hello.js" } } },
    { sleep: 3000 },
    {
      subagent: {
        type: "Explore",
        prompt: "Find where the greeting is printed.",
        steps: [
          { text: "Searching for console.log." },
          { gate: { tool: "Grep", input: { pattern: "console.log" } } },
        ],
      },
    },
    { sleep: 3000 },
    { gate: { tool: "Bash", input: { command: "git status" } } },
    { sleep: 4000 },
  ],
  text: "I read `hello.js`: it prints **hello**. Nothing needs to change.",
});
await import("../test/fixtures/fake-claude.mjs");
