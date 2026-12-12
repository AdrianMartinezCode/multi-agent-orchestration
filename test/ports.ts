// The real workspace and capability adapters, as main/ builds them, for the
// tests that give core its ports. Spread into the deps of a runner, a task
// service or a chain context.
import { capabilityHost } from "../src/adapters/capabilities/session.ts";
import { gitWorkspace } from "../src/adapters/git/workspace.ts";

export const hostPorts = {
  workspace: gitWorkspace,
  capabilities: capabilityHost(),
};
