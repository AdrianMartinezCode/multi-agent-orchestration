import type { IdGenerator } from "../shared/id.generator.ts";
import type { OpenTurn } from "./open-turn.ts";

/**
 * Live per-turn tokens. A token names one agent and one message and dies with the
 * turn, so a Claude Code process can only act as its own agent, and only while
 * its turn runs.
 */
export class OpenTurnRegistry {
  private readonly turns = new Map<string, OpenTurn>();

  constructor(private readonly ids: IdGenerator) {}

  open(turn: Pick<OpenTurn, "agent" | "message" | "workdir">): OpenTurn {
    const open = {
      ...turn,
      token: this.ids.token(),
      outgoing: [],
      questions: [],
      taskOps: [],
      toolCalls: [],
      steps: [],
      tasks: new Map<string, string>(),
      givenReads: new Map<string, number>(),
      hookCalls: [],
    };
    this.turns.set(open.token, open);
    return open;
  }

  /** The open turn for `token`, compared in constant time. */
  get(token: string | undefined): OpenTurn | undefined {
    if (token === undefined) return undefined;
    for (const [key, turn] of this.turns) {
      if (this.ids.sameToken(token, key)) return turn;
    }
    return undefined;
  }

  /** Drops the turn and anything it still holds; its token stops working. */
  close(token: string): void {
    this.turns.delete(token);
  }

  get size(): number {
    return this.turns.size;
  }
}
