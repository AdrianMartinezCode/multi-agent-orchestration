import type { ReactNode } from "react";
import { formatRoute, type Route } from "../route.ts";

type Props = {
  className: string;
  list: ReactNode;
  detail: ReactNode;
  /** Whether something is picked: on a phone the detail then replaces the list. */
  picked: boolean;
  /** The list's own address (`/tasks`), the target of "‹ Back". */
  back: Route;
  backLabel: string;
  onBack: () => void;
};

/**
 * List and detail side by side; from 700 px down one at a time, the address
 * deciding which, so the browser's Back works (ADR 0113).
 */
export function ListDetail({
  className,
  list,
  detail,
  picked,
  back,
  backLabel,
  onBack,
}: Props) {
  return (
    <div className={`${className} ld${picked ? " picked" : ""}`}>
      <div className="ld-list">{list}</div>
      <div className="ld-detail">
        <a
          className="ld-back"
          href={formatRoute(back)}
          onClick={(e) => {
            e.preventDefault();
            onBack();
          }}
        >
          ‹ {backLabel}
        </a>
        {detail}
      </div>
    </div>
  );
}
