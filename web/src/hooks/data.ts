import { api } from "../api.ts";
import type { Pair } from "../chat.ts";
import { useFetched } from "./useFetched.ts";

type OnError = (e: unknown) => void;

/** One agent's details (`GET /api/agents/:id`). */
export const useAgent = (id: string) =>
  useFetched(() => api.agent(id), `agent:${id}`);

/** All tasks (`GET /api/tasks`), for what an agent has open. */
export const useTasks = () => useFetched(() => api.tasks(), "tasks");

/** The model catalogue and its health. */
export const useModels = () => useFetched(() => api.models(), "models");

/** A thread's message graph; null data without a thread. */
export const useGraph = (thread: string | null) =>
  useFetched(
    thread === null ? null : () => api.graph(thread),
    `graph:${thread}`,
  );

/** Per-instance totals for a thread. */
export const useThreadMetrics = (thread: string, onError: OnError) =>
  useFetched(() => api.threadMetrics(thread), `metrics:${thread}`, onError);

/** Runs of one subagent type in a thread. */
export const useSubagentRuns = (
  thread: string,
  agent: string,
  type: string,
  onError: OnError,
) =>
  useFetched(
    () => api.subagentRuns(thread, agent, type),
    `subagent:${thread}/${agent}/${type}`,
    onError,
  );

/** The messages between two participants of a thread. */
export const useConversation = (thread: string, pair: Pair, onError: OnError) =>
  useFetched(
    () => api.conversation(thread, pair.a, pair.b),
    `conversation:${thread}/${pair.a}/${pair.b}`,
    onError,
  );
