import type { AgentDetails } from "../wire.ts";

type Instance = AgentDetails["instances"][number];

const state = (i: Instance) =>
  i.running ? "running" : i.pending > 0 ? `${i.pending} pending` : "idle";

/** The instance worktrees of an instantiated Claude agent (ADR 0051). */
export function Instances({ instances }: { instances: Instance[] }) {
  if (instances.length === 0) return null;
  return (
    <section aria-label="Instances">
      <h3>Instances</h3>
      <p className="hint">
        One git worktree per thread. <code>pnpm cli worktrees --prune</code>{" "}
        removes idle ones with nothing new.
      </p>
      <table className="grid">
        <thead>
          <tr>
            <th>thread</th>
            <th>state</th>
            <th>branch</th>
            <th>ahead</th>
            <th>changes</th>
          </tr>
        </thead>
        <tbody>
          {instances.map((i) => (
            <tr key={i.thread}>
              <td>{i.thread}</td>
              <td>{state(i)}</td>
              <td>
                <code>{i.branch}</code>
              </td>
              <td>{i.ahead ?? "?"}</td>
              <td>{i.dirty ? "uncommitted" : "clean"}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
