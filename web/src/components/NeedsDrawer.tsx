import type { EvalReportView } from "../../../src/contract/evals.ts";
import type { useActions } from "../hooks/useActions.ts";
import type { UiState } from "../model.ts";
import { Drawer } from "./Drawer.tsx";
import { ErrorNotice } from "./ErrorNotice.tsx";
import { NeedsYou } from "./NeedsYou.tsx";

type Props = {
  state: UiState;
  count: number;
  actions: ReturnType<typeof useActions>;
  /** What failed: shown in here, since the drawer covers the page. */
  error: string;
  onDismissError: () => void;
  onClose: () => void;
  onThread: (thread: string) => void;
  onTask: (id: string) => void;
  /** Verdicts on the human's own reports they have not read (ADR 0173). */
  verdicts?: EvalReportView[];
  onReport?: (id: string) => void;
};

/** "Needs you" as a drawer: questions, approvals and tasks that wait for the human (ADR 0111). */
export function NeedsDrawer({
  state,
  count,
  actions,
  error,
  onDismissError,
  onClose,
  onThread,
  onTask,
  verdicts,
  onReport,
}: Props) {
  return (
    <Drawer title={`Needs you (${count})`} label="Needs you" onClose={onClose}>
      <ErrorNotice error={error} onDismiss={onDismissError} inline />
      <NeedsYou
        state={state}
        onDecide={actions.decide}
        onAnswer={actions.answer}
        onAnswerTask={actions.answerTask}
        onSelect={(t) => {
          onThread(t);
          onClose();
        }}
        onOpenTask={(id) => {
          onTask(id);
          onClose();
        }}
        {...(verdicts && { verdicts })}
        onOpenReport={(id) => {
          onReport?.(id);
          onClose();
        }}
      />
    </Drawer>
  );
}
