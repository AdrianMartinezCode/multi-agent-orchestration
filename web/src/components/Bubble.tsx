import { clock } from "../rows.ts";
import { Markdown } from "./Markdown.tsx";
import { Avatar, who } from "./ui.tsx";

type Props = { from: string; to?: string; at: string; body: string };

/** One message: the human's on the right, an agent's on the left (ADR 0060). */
export function Bubble({ from, to, at, body }: Props) {
  const mine = from === "human";
  return (
    <article className={`bubble ${mine ? "mine" : "theirs"}`}>
      <header className="bubble-head">
        {!mine && <Avatar id={from} />}
        <b>{who(from)}</b>
        {to && <span className="muted">to {who(to)}</span>}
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
