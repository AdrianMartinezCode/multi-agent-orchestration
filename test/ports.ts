// The real workspace, capability and grant-key adapters, as main/ builds them,
// for the tests that give core its ports. Spread into the deps of a runner, a
// task service or a chain context.
import { capabilityHost } from "../src/adapters/capabilities/session.ts";
import { gitWorkspace } from "../src/adapters/git/workspace.ts";
import { actionKey } from "../src/adapters/swipl/facts.ts";
import { systemIds } from "../src/adapters/system/ids.ts";

export const hostPorts = {
  workspace: gitWorkspace,
  capabilities: capabilityHost(),
  actionKey,
  ids: systemIds,
};
