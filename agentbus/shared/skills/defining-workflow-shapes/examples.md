# Three whole graphs

Each is the JSON that `workflow` takes as `graph`. Change the agents and the texts to fit the job; keep the shape of the edges.

## A list with a join

One step makes a list, a step runs once for each item, and your own step joins what came back. The `for_each` step is its own join: its edges are taken once, when every item has ended, and it returns the list `results`.

```json
{
  "name": "research-questions",
  "title": "Answer several questions and write one summary",
  "description": "A scout lists the questions, a researcher answers each, you write the summary.",
  "when_to_use": "A topic that splits into questions that do not depend on each other.",
  "not_for": "One question: create a plain task.",
  "start": "split",
  "parameters": [
    { "name": "topic", "type": "text", "description": "What to find out, and what it is for.", "required": true }
  ],
  "limits": { "budget_usd": 6 },
  "nodes": [
    {
      "id": "split",
      "kind": "agent",
      "agent": "scout",
      "instructions": "Split this topic into at most 5 questions that can be answered apart: {{topic}}",
      "outcomes": ["listed"],
      "outputs": [{ "name": "questions", "type": "list" }]
    },
    {
      "id": "answer",
      "kind": "agent",
      "agent": "researcher",
      "instructions": "Answer the question in the input item. It is one part of this topic: {{topic}}. Say for each claim where it comes from.",
      "outcomes": ["answered"],
      "outputs": [{ "name": "answer", "type": "text" }],
      "for_each": { "over": { "node": "split", "output": "questions" }, "max": 5, "at_once": 3 }
    },
    {
      "id": "summary",
      "kind": "agent",
      "agent": "$owner",
      "instructions": "Write the summary of this topic from the answers, and say what stayed open: {{topic}}",
      "inputs": [
        { "node": "answer", "output": "results" },
        { "node": "answer", "output": "left_out" }
      ],
      "outcomes": ["written"],
      "outputs": [{ "name": "summary", "type": "text" }]
    },
    {
      "id": "done",
      "kind": "end",
      "name": "done",
      "result": "success",
      "outputs": [{ "name": "summary", "node": "summary", "output": "summary" }]
    }
  ],
  "edges": [
    { "from": "split", "to": "answer", "on": "listed" },
    { "from": "answer", "to": "summary", "on": "answered" },
    { "from": "summary", "to": "done", "on": "written" }
  ]
}
```

## A loop that ends with the owner

A check sends findings back to the builder, at most twice. When the loop is used up, or the same findings come back, the run stops at you (`$owner`) to decide.

```json
{
  "name": "build-until-checked",
  "title": "Build and check until it passes",
  "description": "The builder builds, the verifier checks, findings go back twice at most, then you decide.",
  "when_to_use": "A change with clear acceptance criteria.",
  "not_for": "A change that still needs a spec.",
  "start": "build",
  "parameters": [
    { "name": "request", "type": "text", "description": "The change, the repo, and how to tell that it works.", "required": true }
  ],
  "limits": { "budget_usd": 8 },
  "nodes": [
    {
      "id": "build",
      "kind": "agent",
      "agent": "builder",
      "instructions": "Make this change, tests first, on your own branch: {{request}}. When findings are given, fix them on the same branch.",
      "inputs": [{ "node": "check", "output": "findings", "optional": true }],
      "outcomes": ["built"],
      "outputs": [{ "name": "branch", "type": "text" }],
      "tags": ["writes"]
    },
    {
      "id": "check",
      "kind": "agent",
      "agent": "verifier",
      "instructions": "Check the branch against this request by running it: {{request}}. List each finding with its file and the failing output.",
      "inputs": [{ "node": "build", "output": "branch" }],
      "outcomes": ["pass", "findings"],
      "outputs": [{ "name": "findings", "type": "list" }],
      "tags": ["checks"]
    },
    {
      "id": "done",
      "kind": "end",
      "name": "done",
      "result": "success",
      "outputs": [{ "name": "branch", "node": "build", "output": "branch" }]
    }
  ],
  "edges": [
    { "from": "build", "to": "check", "on": "built" },
    { "from": "check", "to": "done", "on": "pass" },
    { "from": "check", "to": "build", "on": "findings", "max_times": 2 },
    { "from": "check", "to": "$owner", "on": "exhausted" },
    { "from": "check", "to": "$owner", "on": "unchanged", "output": "findings" }
  ]
}
```

## Two branches with a human step

Two checks run side by side. The human is asked only when both passed (`"join": "all"`); findings of either end the run.

```json
{
  "name": "check-then-ask",
  "title": "Review and verify a branch, then ask before a release",
  "description": "A reviewer and a verifier check one branch side by side; your caller or the human decides.",
  "when_to_use": "A finished branch whose release somebody has to decide.",
  "not_for": "A branch that still has to be built.",
  "start": "notes",
  "parameters": [
    { "name": "branch", "type": "text", "description": "The branch, and what it was meant to do.", "required": true }
  ],
  "limits": { "budget_usd": 5 },
  "nodes": [
    {
      "id": "notes",
      "kind": "agent",
      "agent": "scout",
      "instructions": "Say in a few lines what this branch changes: {{branch}}",
      "outcomes": ["noted"],
      "outputs": [{ "name": "notes", "type": "text" }]
    },
    {
      "id": "review",
      "kind": "agent",
      "agent": "reviewer",
      "instructions": "Review this branch for defects: {{branch}}",
      "outcomes": ["pass", "findings"],
      "outputs": [{ "name": "findings", "type": "list" }]
    },
    {
      "id": "verify",
      "kind": "agent",
      "agent": "verifier",
      "instructions": "Run this branch and check that it does what it says: {{branch}}",
      "outcomes": ["pass", "fail"],
      "outputs": [{ "name": "evidence", "type": "text" }]
    },
    {
      "id": "ask",
      "kind": "human",
      "join": "all",
      "instructions": "Both checks passed. Release this branch? {{branch}}",
      "inputs": [
        { "node": "notes", "output": "notes" },
        { "node": "verify", "output": "evidence" }
      ],
      "outcomes": ["release", "hold"]
    },
    { "id": "released", "kind": "end", "name": "released", "result": "success" },
    { "id": "held", "kind": "end", "name": "held", "result": "stopped" },
    {
      "id": "rejected",
      "kind": "end",
      "name": "rejected",
      "result": "failed",
      "outputs": [
        { "name": "findings", "node": "review", "output": "findings", "optional": true },
        { "name": "evidence", "node": "verify", "output": "evidence", "optional": true }
      ]
    }
  ],
  "edges": [
    { "from": "notes", "to": "review", "on": "noted" },
    { "from": "notes", "to": "verify", "on": "noted" },
    { "from": "review", "to": "ask", "on": "pass" },
    { "from": "verify", "to": "ask", "on": "pass" },
    { "from": "review", "to": "rejected", "on": "findings" },
    { "from": "verify", "to": "rejected", "on": "fail" },
    { "from": "ask", "to": "released", "on": "release" },
    { "from": "ask", "to": "held", "on": "hold" }
  ]
}
```
