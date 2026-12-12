import type { TurnEvent, TurnRequest } from "../../core/domain/types.ts";
import type { ModelAdapter } from "../../ports/model.ts";

/** Events for one model call, or a (possibly async) function deciding them from the request. */
export type FakeScript =
  | TurnEvent[][]
  | ((req: TurnRequest, call: number) => TurnEvent[] | Promise<TurnEvent[]>);

/** A scripted model for tests: no network, records every request it gets. */
export class FakeModel implements ModelAdapter {
  readonly id: string;
  readonly requests: TurnRequest[] = [];
  private readonly script: FakeScript;

  constructor(script: FakeScript, id = "fake") {
    this.script = script;
    this.id = id;
  }

  async *complete(req: TurnRequest): AsyncIterable<TurnEvent> {
    const call = this.requests.length;
    this.requests.push(structuredClone(req));
    const events =
      typeof this.script === "function"
        ? await this.script(req, call)
        : this.script[call];
    if (!events) {
      throw new Error(`FakeModel script has no response for call ${call + 1}`);
    }
    yield* events;
    if (events.at(-1)?.type !== "done") yield { type: "done" };
  }

  cost(): number {
    return 0;
  }

  /** A text reply. */
  static text(text: string): TurnEvent {
    return { type: "text", text };
  }

  /** A tool call; ids are unique per FakeModel process run. */
  static toolCall(name: string, args: Record<string, unknown>): TurnEvent {
    nextCallId += 1;
    return {
      type: "tool_call",
      call: { id: `call_${nextCallId}`, name, args },
    };
  }
}

let nextCallId = 0;
