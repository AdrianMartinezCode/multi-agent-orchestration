// Project plugins (ADR 0154, epic E2): the registry `data/plugins.json` and its
// use cases in `app/` (register, unregister, enable, disable, trust, untrust,
// list, validate). Reached from `pnpm cli plugins ...` (the only way to trust a
// plugin) and `GET /api/plugins` (read-only). There is no agentbus tool for
// trust, and no `external` slot is filled yet (E3 adds the register and
// validate tools).
import { defineFeature } from "../adapter-types.ts";
import { PLUGINS_CLI } from "./adapters/cli.ts";
import { pluginsRoutes } from "./adapters/route.ts";

export const plugins = defineFeature({
  id: "plugins",
  cli: PLUGINS_CLI,
  routes: pluginsRoutes,
});
