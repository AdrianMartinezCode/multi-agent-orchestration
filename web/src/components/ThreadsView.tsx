import type { ReactNode } from "react";
import type { ChatItem, Pair } from "../chat.ts";
import type { useActions } from "../hooks/useActions.ts";
import { partial, type UiState } from "../model.ts";
import type { LiveUse } from "../selectors.ts";
import { entryState, listEntries } from "../thread-list.ts";
import type { Timeline } from "../timeline.ts";
import type { ThreadSummary } from "../wire.ts";
import { FlowPanel, type Side } from "./FlowPanel.tsx";
import { NeedsYouBanner } from "./NeedsYouBanner.tsx";
import { PostForm } from "./PostForm.tsx";
import { ThreadHeader, type ThreadInfo } from "./ThreadHeader.tsx";
import { Transcript } from "./Transcript.tsx";
import type { Shown } from "./ui.tsx";

type Props = {
  state: UiState;
  /** The selected thread's summary, when the list has it. */
  summary: ThreadSummary | undefined;
  /** The thread list, in the rail. */
  rail: ReactNode;
  /** On a phone: the list and the conversation are separate pages. */
  narrow: boolean;
  /** On a phone: show the list, not the conversation (`/threads`). */
  showList: boolean;
  onBack: () => void;
  detailsHidden: boolean;
  onHideDetails: () => void;
  flowOpen: boolean;
  onFlow: (open: boolean) => void;
  chat: ChatItem[];
  actions: ReturnType<typeof useActions>;
  onError: (e: unknown) => void;
  /** Reads the open thread again after that failed. */
  onRetryThread: () => void;
  side: Side;
  onSide: (side: Side) => void;
  onOpenPair: (pair: Pair) => void;
  onDetails: (agent: string | null) => void;
  /** Each agent's state in this thread, for the Flow rows. */
  states: Record<string, Shown>;
  live: (LiveUse & { agent: string })[];
  timeline: Timeline;
};

/** What the header says: the summary's facts, with live questions and thinking counted. */
function threadInfo(state: UiState, summary: ThreadSummary): ThreadInfo {
  const [e] = listEntries(state, [summary]);
  return {
    state: e ? entryState(e) : "done",
    activeAgents: summary.activeAgents,
    costUsd: summary.costUsd,
    budgetUsd: summary.budgetUsd,
    messages: summary.messages,
    // From part of a thread it would be the wrong time.
    startedAt: partial(state) ? undefined : e?.startedAt,
    workflow: summary.workflow,
    step: summary.step,
    recipient: recipientOf(state, summary.id),
  };
}

/** Who the thread is with: the first message's recipient, a team by name (ADR 0096, 0154). */
function recipientOf(state: UiState, thread: string): ThreadInfo["recipient"] {
  const first = state.rows.find(
    (r) => r.type === "message" && r.message.thread === thread,
  );
  if (first?.type !== "message") return undefined;
  const { to, team } = first.message;
  if (team) {
    const name = state.teams.find((t) => t.id === team)?.name;
    return { id: `team:${team}`, ...(name && { name }) };
  }
  const plugin = state.agents.find((a) => a.id === to)?.plugin;
  return { id: to, ...(plugin && { plugin }) };
}

/** Says that the open thread is not all here yet, or could not be read. */
function WholeNotice({
  state,
  onRetry,
}: {
  state: UiState;
  onRetry: () => void;
}) {
  if (!partial(state)) return null;
  const { whole, selected } = state;
  if (whole?.thread === selected && whole.status === "failed") {
    return (
      <p className="whole-note run-error" role="alert">
        Could not load the whole thread: {whole.why.replace(/\.?$/, ".")} Older
        messages may be missing.{" "}
        <button type="button" className="linkish" onClick={onRetry}>
          Try again
        </button>
      </p>
    );
  }
  return (
    <p className="whole-note muted" role="status">
      Loading the whole thread…
    </p>
  );
}

/**
 * The thread view: list, conversation with its composer, and the details
 * panel (ADR 0060, 0111). On a phone it is the list or the conversation,
 * by route (design step 5).
 */
export function ThreadsView(p: Props) {
  const { state, side } = p;
  const questions = state.questions.filter((q) => q.thread === state.selected);
  const approvals = state.approvals.filter((a) => a.thread === state.selected);
  if (p.narrow && p.showList) {
    return (
      <aside className="rail" aria-label="Threads">
        {p.rail}
      </aside>
    );
  }
  return (
    <>
      {!p.narrow && (
        <aside className="rail" aria-label="Threads">
          {p.rail}
        </aside>
      )}
      <main className="thread" aria-label="Thread">
        <ThreadHeader
          thread={state.selected}
          {...(p.summary && {
            title: p.summary.title,
            info: threadInfo(state, p.summary),
          })}
          {...(p.narrow && { onBack: p.onBack })}
          flowOpen={p.flowOpen}
          onFlow={() => p.onFlow(!p.flowOpen)}
          detailsHidden={p.detailsHidden}
          onHideDetails={p.onHideDetails}
          {...(p.actions.busy && { onStop: p.actions.stop })}
        />
        <NeedsYouBanner questions={questions} approvals={approvals} />
        <WholeNotice state={state} onRetry={p.onRetryThread} />
        <Transcript
          state={state}
          items={p.chat}
          onOpen={p.onOpenPair}
          onAnswer={p.actions.answer}
          onDecide={p.actions.decide}
          onRetry={p.actions.retry}
          onDetails={p.onDetails}
        />
        <PostForm
          key={`${state.selected ?? "new"}${side?.kind === "pair" ? `/${side.pair.a}/${side.pair.b}` : ""}`}
          state={state}
          pair={side?.kind === "pair" ? side.pair : null}
          onPost={p.actions.post}
          onError={p.onError}
        />
      </main>
      <FlowPanel
        thread={state.selected}
        state={state}
        summary={p.summary}
        states={p.states}
        side={side}
        onSide={p.onSide}
        onDetails={p.onDetails}
        onError={p.onError}
        onClose={() => p.onFlow(false)}
        live={p.live}
        timeline={p.timeline}
      />
    </>
  );
}
