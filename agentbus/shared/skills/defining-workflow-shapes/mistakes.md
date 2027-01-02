# What `check` says most, and the cure

Each is a wrong graph, what `check` answers (`place: problem`), and what to change. `check` gives every problem at once: fix them all before you call it again.

## An outcome with no edge

```json wrong
{
  "start": "a",
  "nodes": [
    { "id": "a", "kind": "agent", "agent": "reviewer", "instructions": "Review it.", "outcomes": ["pass", "findings"] },
    { "id": "done", "kind": "end", "name": "done", "result": "success" }
  ],
  "edges": [{ "from": "a", "to": "done", "on": "pass" }]
}
```

```text
node a: The outcome `findings` has no edge; draw one from this node, to a node or `$owner`.
```

Cure: draw an edge for every outcome, to a node, an `end` or `$owner`. Or take the outcome away, if nothing after it depends on it.

## A way back with no limit

```json wrong
{
  "start": "build",
  "nodes": [
    { "id": "build", "kind": "agent", "agent": "builder", "instructions": "Build it.", "outcomes": ["built"] },
    { "id": "check", "kind": "agent", "agent": "verifier", "instructions": "Check it.", "outcomes": ["pass", "fail"] },
    { "id": "done", "kind": "end", "name": "done", "result": "success" }
  ],
  "edges": [
    { "from": "build", "to": "check", "on": "built" },
    { "from": "check", "to": "done", "on": "pass" },
    { "from": "check", "to": "build", "on": "fail" }
  ]
}
```

```text
graph: The forward edges form a cycle through `check`, `build`; give one of its edges `max_times`.
```

Cure: give the edge that goes back `max_times`, and from the same node draw an `exhausted` edge.

## A loop with no way on when it is used up

```json wrong
{
  "start": "build",
  "nodes": [
    { "id": "build", "kind": "agent", "agent": "builder", "instructions": "Build it.", "outcomes": ["built"] },
    { "id": "check", "kind": "agent", "agent": "verifier", "instructions": "Check it.", "outcomes": ["pass", "fail"] },
    { "id": "done", "kind": "end", "name": "done", "result": "success" }
  ],
  "edges": [
    { "from": "build", "to": "check", "on": "built" },
    { "from": "check", "to": "done", "on": "pass" },
    { "from": "check", "to": "build", "on": "fail", "max_times": 2 }
  ]
}
```

```text
node check: A loop edge leaves this node; add an `exhausted` edge for when it has no turns left.
```

Cure: add `{"from": "check", "to": "$owner", "on": "exhausted"}`, or lead it to an `end` with `"result": "failed"`.

## Branches that meet with no `join`

```json wrong
{
  "start": "a",
  "nodes": [
    { "id": "a", "kind": "agent", "agent": "scout", "instructions": "Look.", "outcomes": ["done"] },
    { "id": "b", "kind": "agent", "agent": "reviewer", "instructions": "Review.", "outcomes": ["done"] },
    { "id": "c", "kind": "agent", "agent": "verifier", "instructions": "Verify.", "outcomes": ["done"] },
    { "id": "d", "kind": "agent", "agent": "$owner", "instructions": "Sum up.", "outcomes": ["done"] },
    { "id": "done", "kind": "end", "name": "done", "result": "success" }
  ],
  "edges": [
    { "from": "a", "to": "b", "on": "done" },
    { "from": "a", "to": "c", "on": "done" },
    { "from": "b", "to": "d", "on": "done" },
    { "from": "c", "to": "d", "on": "done" },
    { "from": "d", "to": "done", "on": "done" }
  ]
}
```

```text
node d: Side-by-side branches meet here; say `join: all` or `join: some`.
```

Cure: on the node where they meet, `"join": "all"` if it needs both, `"join": "some"` if it takes what came.

## An input from a node that may not have run

```json wrong
{
  "start": "build",
  "nodes": [
    { "id": "build", "kind": "agent", "agent": "builder", "instructions": "Build it.", "outcomes": ["built"], "inputs": [{ "node": "check", "output": "findings" }] },
    { "id": "check", "kind": "agent", "agent": "verifier", "instructions": "Check it.", "outcomes": ["pass", "fail"], "outputs": [{ "name": "findings", "type": "list" }] },
    { "id": "done", "kind": "end", "name": "done", "result": "success" }
  ],
  "edges": [
    { "from": "build", "to": "check", "on": "built" },
    { "from": "check", "to": "done", "on": "pass" },
    { "from": "check", "to": "build", "on": "fail", "max_times": 2 },
    { "from": "check", "to": "$owner", "on": "exhausted" }
  ]
}
```

```text
node build: `check` may not have returned when the input `check.findings` is read; mark it `optional`.
```

Cure: `"optional": true` on that input. It is empty the first time.

## A result, or an unknown name, in the instructions

```json wrong
{
  "start": "a",
  "nodes": [
    { "id": "a", "kind": "agent", "agent": "builder", "instructions": "Do {{request}}.", "outcomes": ["done"] },
    { "id": "done", "kind": "end", "name": "done", "result": "success" }
  ],
  "edges": [{ "from": "a", "to": "done", "on": "done" }]
}
```

```text
node a: The instructions name `{{request}}`, which is no parameter; declare it, or pass a result as an input.
```

Cure: declare the parameter under `parameters`. The result of another node is never written as `{{…}}`: list it in `inputs`.

## An agent that does not exist

```json wrong
{
  "start": "a",
  "nodes": [
    { "id": "a", "kind": "agent", "agent": "programmer", "instructions": "Do it.", "outcomes": ["done"] },
    { "id": "done", "kind": "end", "name": "done", "result": "success" }
  ],
  "edges": [{ "from": "a", "to": "done", "on": "done" }]
}
```

```text
node a: No agent or team is named `programmer`; use one that exists.
```

Cure: use the id of an agent or team that you may hand tasks to, or `$owner`.

## A field that the format does not have

```json wrong
{
  "start": "a",
  "nodes": [
    { "id": "a", "kind": "agent", "agent": "builder", "prompt": "Do it.", "outcomes": ["done"] },
    { "id": "done", "kind": "end", "name": "done", "result": "success" }
  ],
  "edges": [{ "from": "a", "to": "done", "on": "done" }]
}
```

```text
node a: `instructions` is missing; add it (a text).
node a: `prompt` is not a field of an agent node; remove it.
```

Cure: the fields are in `format.md`, and no other is taken. The work of a node is `instructions`; order is drawn by `edges`, not by a field such as `depends_on`.

## Every edge of an outcome narrowed, and no `else`

```json wrong
{
  "start": "a",
  "parameters": [{ "name": "risky", "type": "boolean", "description": "Is it risky.", "required": true }],
  "nodes": [
    { "id": "a", "kind": "agent", "agent": "builder", "instructions": "Do it.", "outcomes": ["done"] },
    { "id": "done", "kind": "end", "name": "done", "result": "success" }
  ],
  "edges": [
    { "from": "a", "to": "done", "on": "done", "when": { "op": "eq", "ref": { "parameter": "risky" }, "value": true } }
  ]
}
```

```text
node a: Every edge of `done` has a `when`; add one with `else: true` for when none holds.
```

Cure: add a second edge for the same outcome with `"else": true`.
