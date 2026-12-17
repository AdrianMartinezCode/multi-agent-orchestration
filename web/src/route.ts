// The page's address (ADR 0112): `/threads/:id`, `/tasks/:id`, `/workflows/:name`,
// `/agents/:id`, `/db/:table`.

export type View =
  | "threads"
  | "tasks"
  | "workflows"
  | "agents"
  | "memory"
  | "metrics"
  | "database";
/** `query` is the address's `?key=value` part; metrics keeps its scope and range there. */
export type Route = {
  view: View;
  id: string | null;
  query?: Record<string, string>;
};

const PREFIX: Record<View, string> = {
  threads: "threads",
  tasks: "tasks",
  workflows: "workflows",
  agents: "agents",
  memory: "memory",
  metrics: "metrics",
  database: "db",
};
const VIEW_OF = new Map(
  (Object.entries(PREFIX) as [View, string][]).map(([v, p]) => [p, v]),
);

const decode = (s: string) => {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
};

export function parseRoute(pathname: string, search = ""): Route {
  const [prefix, id] = pathname.split("/").filter(Boolean);
  const view = prefix === undefined ? undefined : VIEW_OF.get(prefix);
  if (!view) return { view: "threads", id: null };
  const query = Object.fromEntries(new URLSearchParams(search));
  return {
    view,
    id: id === undefined ? null : decode(id),
    ...(Object.keys(query).length > 0 && { query }),
  };
}

export function formatRoute(r: Route): string {
  const path =
    r.id === null
      ? `/${PREFIX[r.view]}`
      : `/${PREFIX[r.view]}/${encodeURIComponent(r.id)}`;
  const query = new URLSearchParams(r.query).toString();
  return query === "" ? path : `${path}?${query}`;
}
