import type { PluginView } from "../src/wire.ts";

/** A loaded, trusted plugin `audio`; `over` changes what a test needs. */
export const plugin = (over: Partial<PluginView> = {}): PluginView => ({
  id: "audio",
  path: "repos/audio",
  enabled: true,
  trustedHash: "",
  workspaces: [],
  addedAt: "",
  name: "Audio",
  version: "0.1.0",
  trust: "current",
  broken: null,
  agents: ["audio.mixer"],
  teams: [],
  workflows: [],
  skills: [],
  rules: [],
  manifestId: null,
  errors: [],
  codeOff: [],
  ...over,
});
