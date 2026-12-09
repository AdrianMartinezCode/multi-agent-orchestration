import { cellText, hideMarkers, soulBody } from "../definition.ts";
import { targetName } from "../teams.ts";
import type { AgentDetails as Details, TeamView } from "../wire.ts";
import { Markdown } from "./Markdown.tsx";
import { ModelRouting } from "./ModelRouting.tsx";

type Definition = Details["definition"];

/** The agent.md definition as loaded: frontmatter, role, soul and memory. */
function DefinitionBody({
  def,
  teams,
}: {
  def: Exclude<Definition, { error: string }>;
  teams: TeamView[];
}) {
  return (
    <>
      {def.frontmatter.team && (
        <p className="team-line">
          Team: {targetName(`team:${def.frontmatter.team}`, teams)} (
          <code>team:{def.frontmatter.team}</code>) ·{" "}
          {def.frontmatter.teamRole ?? "member"}
        </p>
      )}
      <table className="kv">
        <tbody>
          {Object.entries(def.frontmatter).map(([k, v]) => (
            <tr key={k}>
              <th>{k}</th>
              <td>{cellText(v)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <h4>Role</h4>
      <p className="hint">agent.md: the first part of the prompt.</p>
      <pre className="prompt">{def.systemPrompt}</pre>
      <section aria-label="Soul" className="soul">
        <h4>Soul</h4>
        {def.soul.trim() ? (
          <>
            <p className="hint">
              SOUL.md: stance and voice, read right after the role.
            </p>
            <Markdown text={soulBody(def.soul)} />
          </>
        ) : (
          <p className="hint">No SOUL.md.</p>
        )}
      </section>
      <h4>Memory</h4>
      {hideMarkers(def.memory).trim() ? (
        <Markdown text={hideMarkers(def.memory)} />
      ) : (
        <p className="hint">No notes yet.</p>
      )}
    </>
  );
}

/** The Definition section, then the model routing of a provider agent. */
export function AgentDefinition({
  def,
  teams,
}: {
  def: Definition | undefined;
  teams: TeamView[];
}) {
  const loaded = def && !("error" in def) ? def : undefined;
  return (
    <>
      <section aria-label="Definition">
        <h3>Definition</h3>
        {def && "error" in def ? (
          <p className="error">agent.md does not load: {def.error}</p>
        ) : (
          loaded && <DefinitionBody def={loaded} teams={teams} />
        )}
      </section>
      {loaded?.frontmatter.route === "provider" && loaded.frontmatter.model && (
        <ModelRouting model={loaded.frontmatter.model} />
      )}
    </>
  );
}
