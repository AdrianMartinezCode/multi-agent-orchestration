import { when } from "../format.ts";
import { Markdown } from "./Markdown.tsx";
import { Avatar, who } from "./ui.tsx";

type Props = {
  from: string;
  to?: string;
  at: string;
  body: string;
  /** The model that answered a native turn (ADR 0062). */
  model?: string;
  /** The name of the team the message was sent to; `to` is then its lead (ADR 0096). */
  team?: string;
};

/** One message: the human's on the right, an agent's on the left (ADR 0060). */
export function Bubble({ from, to, at, body, model, team }: Props) {
  const mine = from === "human";
  return (
    <article className={`bubble ${mine ? "mine" : "theirs"}`}>
      <header className="bubble-head">
        {!mine && <Avatar id={from} />}
        <b>{who(from)}</b>
        {to && (
          <span className="muted">
            {team ? `to ${team} via ${who(to)}` : `to ${who(to)}`}
          </span>
        )}
        {model && (
          <span className="muted" title="The model that answered">
            by {model}
          </span>
        )}
        <time className="muted" dateTime={at}>
          {when(at)}
        </time>
      </header>
      <div className="body">
        <Markdown text={body} />
      </div>
    </article>
  );
}
