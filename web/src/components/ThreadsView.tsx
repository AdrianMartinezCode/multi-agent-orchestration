import type { ReactNode } from "react";
import type { ChatItem, Pair } from "../chat.ts";
import type { useActions } from "../hooks/useActions.ts";
import type { UiState } from "../model.ts";
import type { LiveUse } from "../selectors.ts";
import { participants } from "../thread.ts";
import type { Timeline } from "../timeline.ts";
import type { ThreadSummary } from "../wire.ts";
import { FlowPanel, type Side } from "./FlowPanel.tsx";
import { PostForm } from "./PostForm.tsx";
import { ThreadHeader } from "./ThreadHeader.tsx";
import { Transcript } from "./Transcript.tsx";
import type { Shown } from "./ui.tsx";

type Props = {
  state: UiState;
  /** The selected thread's summary, when the list has it. */
  summary: ThreadSummary | undefined;
  /** The rail's content (threads and roster), shown unless it is a drawer. */
  rail: ReactNode;
  railOpen: boolean;
  onRail: () => void;
  flowOpen: boolean;
  onFlow: (open: boolean) => void;
  chat: ChatItem[];
  actions: ReturnType<typeof useActions>;
  error: string;
  onError: (e: unknown) => void;
  side: Side;
  onSide: (side: Side) => void;
  onOpenPair: (pair: Pair) => void;
  onDetails: (agent: string | null) => void;
  /** Each agent's state in this thread, for the Flow rows. */
  states: Record<string, Shown>;
  live: (LiveUse & { agent: string })[];
  timeline: Timeline;
};

/** The thread view: rail, transcript with its composer, and the details panel (ADR 0060, 0111). */
export function ThreadsView(p: Props) {
  const { state, side } = p;
  return (
    <>
      <aside className="rail" aria-label="Threads and agents">
        {!p.railOpen && p.rail}
      </aside>
      <main className="thread" aria-label="Thread">
        <ThreadHeader
          thread={state.selected}
          {...(p.summary && { title: p.summary.title })}
          agents={state.selected ? participants(state, state.selected) : []}
          railOpen={p.railOpen}
          onRail={p.onRail}
          flowOpen={p.flowOpen}
          onFlow={() => p.onFlow(!p.flowOpen)}
          {...(p.actions.busy && { onStop: p.actions.stop })}
        />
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
          error={p.error}
          pair={side?.kind === "pair" ? side.pair : null}
          onPost={p.actions.post}
          onError={p.onError}
        />
      </main>
      <FlowPanel
        thread={state.selected}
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
