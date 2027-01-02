// For the agent of a node that ended its turn without `finish_node`.

import { oneLine } from "../../../../core/shared/data-block.ts";
import { type Ending, howToEnd } from "./node-brief.ts";

export function nodeReminder(step: string, ending: Ending): string {
  return [
    `Your turn ended, but step \`${oneLine(step)}\` of the workflow has no result: you did not call \`finish_node\`. Call it now.`,
    "This is the only reminder. After it, the one who started the workflow decides. If you cannot do the step, say why and end your turn.",
    howToEnd(ending),
  ].join("\n\n");
}
