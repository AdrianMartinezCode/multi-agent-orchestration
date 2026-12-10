// One panel per workflow kind (ADR 0118); a new kind is a component here plus
// a line below. A kind the page does not know is drawn as a sequence.
import type { ComponentType } from "react";
import { AdaptivePanel } from "./AdaptivePanel.tsx";
import { SequencePanel } from "./SequencePanel.tsx";
import type { KindPanelProps } from "./types.ts";
import { VerificationLoopPanel } from "./VerificationLoopPanel.tsx";

const PANELS: Record<string, ComponentType<KindPanelProps>> = {
  sequence: SequencePanel,
  "verification-loop": VerificationLoopPanel,
  adaptive: AdaptivePanel,
};

/** The words for a kind on chips: "verification loop". */
const LABELS: Record<string, string> = {
  sequence: "sequence",
  "verification-loop": "verification loop",
  adaptive: "adaptive",
};

export function kindPanel(kind: string | undefined) {
  return PANELS[kind ?? "sequence"] ?? SequencePanel;
}

export function kindLabel(kind: string | undefined): string {
  return LABELS[kind ?? "sequence"] ?? kind ?? "sequence";
}

export type { KindPanelProps } from "./types.ts";
