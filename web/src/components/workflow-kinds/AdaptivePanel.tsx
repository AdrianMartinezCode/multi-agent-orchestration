import { SequencePanel } from "./SequencePanel.tsx";
import type { KindPanelProps } from "./types.ts";

/** An adaptive workflow (ADR 0118); drawn as a sequence until its own change. */
export function AdaptivePanel(props: KindPanelProps) {
  return <SequencePanel {...props} />;
}
