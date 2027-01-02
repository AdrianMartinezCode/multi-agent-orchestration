# C4: a channel as a parameter of a workflow

Needs C1. The rules are in [semantics.md](semantics.md), "Which channels an instance is in". After this epic a shape says which channel the steps of its runs use. Nobody is offered the tool before C5.

## The parameter

- `channel` at the top of a graph: `own` or `none`, or left out. It is a field of `Graph`, so it is versioned with the shape and copied into each run's own graph. No migration: graphs are stored as JSON. A stored graph without it reads as before.
- It is checked with the other values of a graph, in its JSON form and its schema, in `format` (the help that agents and the terminal read), in `import` and `export`, and in the folder form of plugins.
- `start` takes `channel` too, which replaces the shape's value in the graph of this run. A revision of a run cannot change it, because its messages are already in one channel; the refusal says so.
- `own` and `none` change nothing else: no right, no budget, no approval. A wider reach inside one piece of work is intended (semantics, "Security").

## Finding the channels of a task

`find-channels` looks only at the tree of tasks today. It learns of runs through a port of the channels feature, implemented over the workflows feature in `src/main`, so that neither feature imports the other. The port answers in one read for a set of tasks: in which run each is a step, that run's `channel`, its owner's task, the run it is nested in, and which runs a task owns.

The nearest channel above task T:

1. If T is a step of run R: with `own`, it is R's channel. With `none`, there is none, and the search ends. Left out: the same question for the run that R is nested in; if there is none, go on with R's owner task as in 2, the owner itself included.
2. Otherwise go to the parent task P: if P opens a channel, it is that one. If not, the same question for P, from 1.

What T owns: the channel of its own task, if its agent leads a team, and the channel of each run with `own` that it owns, nested ones included, also after the run has ended.

Who is in a channel follows from the same rule turned round: a task is a member exactly when the channel is its nearest one, or it owns it. So the steps of a run with `own` or `none` are **not** members of the channel of the owner's task. Build both directions on one pure function, with a property test over random trees of tasks and runs: T is in the members of a channel if and only if that channel is among the channels of T.

`@lead` in a run's channel is the owner's task. A run's channel takes no more posts once the run has ended, even if its owner's task goes on.

## Posting

An instance in several channels posts to the one it owns **by its task**, otherwise to the one above it. An owner of a run therefore names the run's channel when it posts there. The answers and the texts name a run's channel with the name of its shape, so that an agent can tell them apart.

## The default shapes

Left as they are, without `channel`: their steps use the channel of their owner's task, which is what the lead of a team expects. Reviewers and verifiers in them take no part in any case. Whether one of them should have `own` is decided with the comparison in C7.

## Tests

The JSON there and back with and without the field; a wrong value refused with the others at once; `start` that overrides; a revision refused; the property test; nested runs (`own` in `own`, left out in `own`, left out in `none`, `own` in `none`); `for_each` steps together in one channel; a step whose agent leads a team; a run that ended and its owner that still reads; the contract golden files of `format` and the schema.

## Slices

1. The parameter: graph, checks, JSON, `format`, `start`, revision.
2. The port and the rule for both directions, with the property test.
3. Names of channels in the texts, and the end of a run.
