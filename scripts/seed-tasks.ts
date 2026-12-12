// Demo tasks for the page's Tasks view (ADR 0070): one completed research
// run with its workers, one working, one waiting on the human. Event logs
// only; their threads hold no messages, so nothing runs.
import type { Store } from "../src/ports/store/store.ts";

export function seedTasks(store: Store): void {
  const t = store.tasks;

  const done = t.create({
    agent: "researcher",
    requestedBy: "external:term",
    input:
      "Compare durable queues for local agents: SQLite, Redis streams, NATS. Which fits a single-machine setup?",
    budgetUsd: 3,
  });
  t.setState(done.id, "working");
  t.append(done.id, "run.started", {
    messageId: "m-demo-r1",
    agent: "researcher",
  });
  const workers = [
    [
      "tu-1",
      "research-worker",
      "SQLite as a queue: locking, WAL, throughput",
      "Found 6 sources; WAL handles our load.",
    ],
    [
      "tu-2",
      "research-worker",
      "Redis streams and NATS JetStream for one machine",
      "Both need a daemon; overkill locally.",
    ],
    ["tu-3", "citation-checker", "Cite the report", "Added 9 citations."],
  ] as const;
  for (const [id, subagent, description] of workers) {
    t.append(done.id, "subagent.started", {
      subagent,
      toolUseId: id,
      description,
    });
  }
  for (const [id, subagent, , summary] of workers) {
    t.append(done.id, "subagent.done", {
      subagent,
      toolUseId: id,
      status: "completed",
      summary,
    });
  }
  t.append(done.id, "run.done", {
    messageId: "m-demo-r1",
    agent: "researcher",
    status: "done",
  });
  t.addCost(done.id, 1.84);
  t.setState(done.id, "completed", {
    result:
      "Report: `runs/" +
      done.id +
      "/report.md`.\n\n**SQLite** fits: one file, no daemon, WAL gives enough throughput; Redis and NATS add a process to run.",
  });

  const working = t.create({
    agent: "researcher",
    requestedBy: "human",
    input: "What do A2A task states map to in our queue?",
    budgetUsd: 3,
  });
  t.setState(working.id, "working");
  t.append(working.id, "run.started", {
    messageId: "m-demo-r2",
    agent: "researcher",
  });
  t.append(working.id, "subagent.started", {
    subagent: "research-worker",
    toolUseId: "tu-4",
    description: "Read the A2A spec's task lifecycle",
  });
  t.addCost(working.id, 0.42);

  const asking = t.create({
    agent: "researcher",
    requestedBy: "human",
    input: "Research model routers.",
    budgetUsd: 3,
  });
  t.setState(asking.id, "working");
  t.append(asking.id, "run.started", {
    messageId: "m-demo-r3",
    agent: "researcher",
  });
  t.append(asking.id, "run.done", {
    messageId: "m-demo-r3",
    agent: "researcher",
    status: "done",
  });
  t.addCost(asking.id, 0.05);
  t.setState(asking.id, "input-required", {
    question:
      "Routers for what: cost, latency, or task type? And open-source only?",
  });

  // A task sent to team:dev lands on its lead, which hands a piece to architect.
  const team = t.create({
    agent: "lead",
    team: "dev",
    requestedBy: "external:term",
    input: "Add a team filter to the task list.",
    budgetUsd: 3,
  });
  t.setState(team.id, "working");
  t.append(team.id, "run.started", {
    messageId: "m-demo-r4",
    agent: "lead",
  });
  t.addCost(team.id, 0.18);
  const spec = t.create({
    agent: "architect",
    requestedBy: "lead",
    parentTaskId: team.id,
    input: "Spec a `team` filter for the Tasks view.",
    budgetUsd: 1,
  });
  t.setState(spec.id, "working");
  t.append(spec.id, "run.started", {
    messageId: "m-demo-r5",
    agent: "architect",
  });
}
