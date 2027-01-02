# The format of a graph

JSON. Any field not listed here is a problem. "yes" in Needed means the check refuses the graph without it. Ids and names are your own words; a shape's `name` is lower case with dashes.

### a graph / a shape

`check` and `start` take a graph. `define`, and `start` with no `shape`, also need the five texts.

| Field | Type | Needed | What it means |
|---|---|---|---|
| `name` | text | for a shape | `review-loop`: lower case, digits, dashes |
| `title` | text | for a shape | a few words |
| `description` | text | for a shape | what it does |
| `when_to_use` | text | for a shape | the job it fits; others choose by this |
| `not_for` | text | for a shape | what looks alike and does not fit |
| `start` | node id | yes | the one node that begins |
| `nodes` | list of nodes | yes | at most 40 |
| `edges` | list of edges | yes | at most 200 |
| `parameters` | list of parameters | no | what each run fills in |
| `limits` | limits | no | of the whole run |
| `documents` | list of documents | no | markdown that nodes attach by name |
| `policies` | `["check_writes"]` | no | every `writes` node is followed by a `checks` node |

### a parameter

| Field | Type | Needed | What it means |
|---|---|---|---|
| `name` | text | yes | used as `{{name}}` in instructions |
| `type` | `text`, `number`, `boolean`, `list`, `json` | yes | |
| `description` | text | yes | what to put in, so that a stranger could |
| `required` | boolean | yes | must a run give it |
| `default` | a value of the type | no | used when a run gives none |
| `allowed` | list of values | no | the only values taken |
| `min_items` | whole number from 1 | no | fewest items of a `list` |

### the limits

The value of `limits`.

| Field | Type | Needed | What it means |
|---|---|---|---|
| `budget_usd` | number | no | the most the run may spend, if `start` gives none |
| `hours` | number | no | after this nothing new starts |
| `max_executions` | number | no | steps run in all, items and retries counted; at most 100 |

### a document

| Field | Type | Needed | What it means |
|---|---|---|---|
| `name` | text | yes | what a node's `documents` lists |
| `text` | markdown | yes | given to that node in full |

## Nodes

Four kinds, told apart by `kind`.

### an agent node

| Field | Type | Needed | What it means |
|---|---|---|---|
| `id` | text | yes | unique; edges name it |
| `kind` | `"agent"` | yes | |
| `agent` | agent or team id, `"$owner"`, a list of ids, or `{"parameter": name}` | yes | who does it; with a list, the owner chooses at `start` |
| `instructions` | text | yes | the work. May use `{{parameter}}`, never another node's result |
| `outcomes` | list of texts | yes | how it can end, best first; at most 10 |
| `inputs` | list of inputs | no | results of other nodes that it reads |
| `outputs` | list of outputs | no | what it must return |
| `acceptance` | text | no | how to tell the work is good; `{{parameter}}` allowed |
| `join` | `all` or `some` | where branches meet | see below |
| `for_each` | for_each | no | run once for each item of a list |
| `max_runs` | 1 to 10 | no | only on a node that a loop edge enters |
| `retry` | 0 to 3 | no | tries again after a failure |
| `effort` | `low`, `medium`, `high`, `xhigh`, `max`, or `{"parameter": name}` | no | how hard the agent thinks |
| `budget_usd` | number | no | the most for this step |
| `timeout` | minutes | no | |
| `context` | `"fresh"` or a context | no | leave out for a fresh conversation |
| `documents` | list of names | no | documents of the graph to attach |
| `tags` | list of `writes`, `checks` | no | `writes` changes files; `checks` judges them |

### a context

| Field | Type | Needed | What it means |
|---|---|---|---|
| `same_as` | node id | yes | go on in that node's conversation: same agent, always ended before |

### a human node

A question to your caller, or to the human. It has no agent and no `outputs`: it returns `text`, and `choices` when `multiple`.

| Field | Type | Needed | What it means |
|---|---|---|---|
| `id` | text | yes | |
| `kind` | `"human"` | yes | |
| `instructions` | text | yes | the question |
| `outcomes` | list of texts | yes | the options, best first |
| `inputs` | list of inputs | no | what is shown with the question |
| `asks` | `caller` or `human` | no | `caller`, the default, asks your task's caller if there is one; `human` always the human |
| `multiple` | boolean | no | several options may be picked |
| `documents` | list of names | no | |
| `join` | `all` or `some` | where branches meet | |
| `max_runs` | 1 to 10 | no | |
| `tags` | list | no | |

### a workflow node

Runs another shape as one step. Its `outcomes` are that shape's end names.

| Field | Type | Needed | What it means |
|---|---|---|---|
| `id` | text | yes | |
| `kind` | `"workflow"` | yes | |
| `shape` | shape name or id | yes | at most 3 deep, never itself |
| `outcomes` | list of end names | yes | best first |
| `with` | object | no | by parameter of the shape: a value, `{"parameter": name}`, `{"node": id, "output": name}`, or `{"item": true}` or `{"item": "field"}` |
| `inputs` | list of inputs | no | |
| `outputs` | list of outputs | no | outputs of the shape's ends |
| `for_each` | for_each | no | |
| `join` | `all` or `some` | where branches meet | |
| `max_runs` | 1 to 10 | no | |
| `retry` | 0 to 3 | no | |
| `budget_usd` | number | no | |
| `timeout` | minutes | no | |
| `tags` | list | no | |

### an end node

| Field | Type | Needed | What it means |
|---|---|---|---|
| `id` | text | yes | |
| `kind` | `"end"` | yes | |
| `name` | text | yes | shown in the report |
| `result` | `success`, `failed`, `stopped` | yes | the run takes the worst end it reached |
| `outputs` | list of end outputs | no | what the run returns |

### an input

| Field | Type | Needed | What it means |
|---|---|---|---|
| `node` | node id | yes | whose result |
| `output` | text | yes | which output of it |
| `optional` | boolean | when it may not have run | empty until it has |
| `rounds` | `last` or `all` | no | `all` gives one entry for each time it ran |

### an output of an end

| Field | Type | Needed | What it means |
|---|---|---|---|
| `name` | text | yes | the name the run returns it under |
| `node` | node id | yes | |
| `output` | text | yes | |
| `optional` | boolean | when it may not have run | |
| `rounds` | `last` or `all` | no | |

### an output

| Field | Type | Needed | What it means |
|---|---|---|---|
| `name` | text | yes | |
| `type` | `text`, `number`, `boolean`, `list`, `json` | yes | at most 16 KB each: pass a path or a branch for more |

### a for_each

The node starts once, ends once, and its outcome is the worst among the items. It returns the lists `results` (item, outcome, outputs of each), `left_out`, and with `allow_failed_items` also `failed_items`. Others read these, not its declared `outputs`.

| Field | Type | Needed | What it means |
|---|---|---|---|
| `over` | a parameter reference or an output reference | yes | the list |
| `max` | up to 20 | no | the rest goes to `left_out` |
| `at_once` | number | no | side by side; 1 by default |
| `allow_failed_items` | boolean | no | without it one failed item fails the node |

### a parameter reference

| Field | Type | Needed | What it means |
|---|---|---|---|
| `parameter` | parameter name | yes | `{"parameter": "areas"}` |

### an output reference

| Field | Type | Needed | What it means |
|---|---|---|---|
| `node` | node id | yes | |
| `output` | output name | yes | |

## Edges

### an edge

| Field | Type | Needed | What it means |
|---|---|---|---|
| `from` | node id | yes | |
| `to` | node id or `"$owner"` | yes | `$owner` stops there for you to decide |
| `on` | an outcome of `from`, `error`, `exhausted`, `unchanged` | yes | when it is taken |
| `max_times` | 1 to 10 | on an edge that goes back | makes it a loop edge |
| `output` | a `list` output of `from` | on an `unchanged` edge | taken when a loop would repeat the same findings |
| `when` | a condition | no | narrows the edge |
| `else` | boolean | when every edge of the outcome has `when` | taken when none of those is |

`error` is taken when the node failed after its retries; without such an edge you are asked. `exhausted` is needed from every node that a loop edge leaves. Several edges on one outcome are all taken: that starts branches.

## Conditions, for `when`

A `ref` is a parameter reference or an output reference.

### an all condition

| Field | Type | Needed | What it means |
|---|---|---|---|
| `all` | list of conditions | yes | every one holds |

### an any condition

| Field | Type | Needed | What it means |
|---|---|---|---|
| `any` | list of conditions | yes | one holds |

### a not condition

| Field | Type | Needed | What it means |
|---|---|---|---|
| `not` | a condition | yes | it does not hold |

### an eq or ne comparison / a gt, gte, lt or lte comparison / an in comparison / an empty comparison

`op` is `eq`, `ne`, `gt`, `gte`, `lt`, `lte`, `in` or `empty`. `empty` takes no `value`; `in` takes a list.

| Field | Type | Needed | What it means |
|---|---|---|---|
| `op` | text | yes | |
| `ref` | a reference | yes | what is compared |
| `value` | text, number, boolean; a list for `in` | except `empty` | |

## Joins

Where two branches that run side by side meet, the node says `"join": "all"` (start only if every branch arrived; one that turned away drops it) or `"join": "some"` (start with what came). An `end` never says it.
