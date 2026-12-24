import type { ReactNode } from "react";
import { formatRoute, type Route } from "../route.ts";

/**
 * A link to a page address. A plain click goes there without a reload; a click
 * with ctrl, meta or shift, or a middle click, is left to the browser.
 */
export function RouteLink({
  to,
  onOpen,
  className,
  title,
  current,
  children,
}: {
  to: Route;
  onOpen: (r: Route) => void;
  className?: string;
  title?: string;
  /** The link to what is on screen. */
  current?: boolean;
  children: ReactNode;
}) {
  return (
    <a
      href={formatRoute(to)}
      className={className}
      title={title}
      aria-current={current ? "page" : undefined}
      onClick={(e) => {
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
        e.preventDefault();
        onOpen(to);
      }}
    >
      {children}
    </a>
  );
}
