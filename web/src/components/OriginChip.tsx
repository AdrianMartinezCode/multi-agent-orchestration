import { useAgentPlugin, usePlugin } from "../plugins.ts";
import { Icon } from "./ui.tsx";

/**
 * Where an agent comes from, when it is not this project: a plug and the
 * plugin's id on a violet tint (ADR 0154, epic E5). Core's agents get none, so
 * no chip means "this project". The full id stays in the text and the title.
 */
export function OriginChip({
  plugin,
  size = "sm",
}: {
  plugin: string | undefined;
  size?: "sm" | "lg";
}) {
  const path = usePlugin(plugin ?? "")?.path;
  if (!plugin || plugin === "core") return null;
  return (
    <span
      className={`origin-chip${size === "lg" ? " lg" : ""}`}
      title={`From plugin ${plugin}${path ? ` · ${path}` : ""}`}
    >
      <Icon.Plugin size={size === "lg" ? 14 : 12} aria-hidden="true" />
      <span className="origin-chip-text">{plugin}</span>
    </span>
  );
}

/** The origin chip for an agent known only by its id: views with no agent cards at hand (ADR 0158). */
export function AgentOrigin({ id }: { id: string }) {
  return <OriginChip plugin={useAgentPlugin(id)} />;
}
