import { SequencePanel } from "./SequencePanel.tsx";
import type { KindPanelProps } from "./types.ts";

/** A verification loop (ADR 0118); drawn as a sequence until its own change. */
export function VerificationLoopPanel(props: KindPanelProps) {
  return <SequencePanel {...props} />;
}
