import type { Option, RecipientOptions } from "../teams.ts";

type Props = {
  /** The visible label: "To", "New task for". */
  label: string;
  /** The label's class: the post form's layout is `to`. */
  className?: string;
  options: RecipientOptions;
  value: string;
  onChange: (value: string) => void;
};

const items = (list: Option[]) =>
  list.map((o) => (
    <option key={o.value} value={o.value}>
      {o.label}
    </option>
  ));

/** A labelled select of teams first, then agents grouped like the roster (ADR 0096). */
export function RecipientSelect({
  label,
  className,
  options,
  value,
  onChange,
}: Props) {
  // With no teams the agents stay one flat list, as before.
  const grouped = options.teams.length > 0;
  return (
    <label {...(className && { className })}>
      <span>{label}</span>{" "}
      <select value={value} onChange={(e) => onChange(e.target.value)}>
        {grouped && <optgroup label="Teams">{items(options.teams)}</optgroup>}
        {options.groups.map((g) =>
          grouped ? (
            <optgroup key={g.label} label={g.label}>
              {items(g.options)}
            </optgroup>
          ) : (
            items(g.options)
          ),
        )}
      </select>
    </label>
  );
}
