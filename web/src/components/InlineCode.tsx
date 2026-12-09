import { splitCode } from "../task-list.ts";

/** Text with `backtick` spans drawn as code, not raw backticks. */
export function InlineCode({ text }: { text: string }) {
  return (
    <>
      {splitCode(text).map((p, i) =>
        p.code ? (
          // biome-ignore lint/suspicious/noArrayIndexKey: parts are derived from one string
          <code key={i}>{p.text}</code>
        ) : (
          // biome-ignore lint/suspicious/noArrayIndexKey: parts are derived from one string
          <span key={i}>{p.text}</span>
        ),
      )}
    </>
  );
}
