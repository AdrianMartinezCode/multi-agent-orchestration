// Project plugins (ADR 0154, epic E2): the registry `data/plugins.json` and its
// use cases, in `app/` (register, unregister, enable, disable, trust, untrust,
// list, validate). The CLI, routes and agentbus tools that call them are the next
// step, so the feature has no slot filled yet.
import { defineFeature } from "../adapter-types.ts";

export const plugins = defineFeature({
  id: "plugins",
});
