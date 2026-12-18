import { useContext } from "react";
import { OpenRouteContext } from "../hooks/openRoute.ts";
import { useAgentPlugin, usePlugin } from "../plugins.ts";
import { RouteLink } from "./RouteLink.tsx";
import { Icon } from "./ui.tsx";

/**
 * Where an agent comes from, when it is not this project: a plug and the
 * plugin's id on a violet tint (ADR 0154, epic E5). Core's agents get none, so
 * no chip means "this project". The full id stays in the text and the title.
 * `link` opts in to a link to the plugin's page (ADR 0158); the default is a
 * span, so the chips on other tabs and inside buttons stay as they were.
 */
export function OriginChip({
  plugin,
  size = "sm",
  link = false,
}: {
  plugin: string | undefined;
  size?: "sm" | "lg";
  link?: boolean;
}) {
  const path = usePlugin(plugin ?? "")?.path;
  const open = useContext(OpenRouteContext);
  if (!plugin || plugin === "core") return null;
  const className = `origin-chip${size === "lg" ? " lg" : ""}`;
  const body = (
    <>
      <Icon.Plugin size={size === "lg" ? 14 : 12} aria-hidden="true" />
      <span className="origin-chip-text">{plugin}</span>
    </>
  );
  if (link) {
    return (
      <RouteLink
        to={{ view: "plugins", id: plugin }}
        onOpen={open}
        className={`${className} link`}
        title={`Open plugin ${plugin}${path ? ` · ${path}` : ""}`}
      >
        {body}
      </RouteLink>
    );
  }
  return (
    <span
      className={className}
      title={`From plugin ${plugin}${path ? ` · ${path}` : ""}`}
    >
      {body}
    </span>
  );
}

/** The origin chip for an agent known only by its id: views with no agent cards at hand (ADR 0158). */
export function AgentOrigin({ id }: { id: string }) {
  return <OriginChip plugin={useAgentPlugin(id)} />;
}
