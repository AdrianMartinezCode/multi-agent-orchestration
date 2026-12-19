// The page's address (ADR 0112): `/threads/:id`, `/tasks/:id`, `/workflows/:name`,
// `/agents/:id`, `/teams/:id`, `/plugins/:id` (the registered id), `/db/:table`,
// and `/evals` with its sub-tab as the id (`/evals/table`). A drawer's tab is
// `?tab=`.

export type View =
  | "threads"
  | "tasks"
  | "workflows"
  | "agents"
  | "plugins"
  | "memory"
  | "gate"
  | "metrics"
  | "evals"
  | "teams"
  | "database";
/**
 * `query` is the address's `?key=value` part; metrics keeps its scope and range
 * there. `sub` is a third path part: the gate's `/gate/decisions/12`.
 */
export type Route = {
  view: View;
  id: string | null;
  sub?: string;
  query?: Record<string, string>;
};

const PREFIX: Record<View, string> = {
  threads: "threads",
  tasks: "tasks",
  workflows: "workflows",
  agents: "agents",
  plugins: "plugins",
  memory: "memory",
  gate: "gate",
  metrics: "metrics",
  evals: "evals",
  teams: "teams",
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
  const [prefix, id, sub] = pathname.split("/").filter(Boolean);
  const view = prefix === undefined ? undefined : VIEW_OF.get(prefix);
  if (!view) return { view: "threads", id: null };
  const query = Object.fromEntries(new URLSearchParams(search));
  return {
    view,
    id: id === undefined ? null : decode(id),
    ...(sub !== undefined && { sub: decode(sub) }),
    ...(Object.keys(query).length > 0 && { query }),
  };
}

export function formatRoute(r: Route): string {
  const head = `/${PREFIX[r.view]}`;
  const path =
    r.id === null
      ? head
      : r.sub === undefined
        ? `${head}/${encodeURIComponent(r.id)}`
        : `${head}/${encodeURIComponent(r.id)}/${encodeURIComponent(r.sub)}`;
  const query = new URLSearchParams(r.query).toString();
  return query === "" ? path : `${path}?${query}`;
}
