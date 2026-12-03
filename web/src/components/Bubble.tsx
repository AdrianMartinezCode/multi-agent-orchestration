import { clock } from "../rows.ts";
import { Markdown } from "./Markdown.tsx";
import { Avatar, who } from "./ui.tsx";

type Props = {
  from: string;
  to?: string;
  at: string;
  body: string;
  /** The model that answered a native turn (ADR 0062). */
  model?: string;
};

/** One message: the human's on the right, an agent's on the left (ADR 0060). */
export function Bubble({ from, to, at, body, model }: Props) {
  const mine = from === "human";
  return (
    <article className={`bubble ${mine ? "mine" : "theirs"}`}>
      <header className="bubble-head">
        {!mine && <Avatar id={from} />}
        <b>{who(from)}</b>
        {to && <span className="muted">to {who(to)}</span>}
        {model && (
          <span className="muted" title="The model that answered">
            by {model}
          </span>
        )}
        <time className="muted" dateTime={at}>
          {clock(at)}
        </time>
      </header>
      <div className="body">
        <Markdown text={body} />
      </div>
    </article>
  );
}
