// Runs a capability tool for a native turn (ADR 0100), once the chain has
// allowed it as the Claude tool `mcp__<capability>__<tool>` (ADR 0128), the
// same action a Claude agent's call is. Called on the turn's server at once
// (not held for the commit); a throw propagates.

import type { CapabilitySession } from "../adapters/capabilities/session.ts";
import type { ToolCall } from "../core/domain/types.ts";

export function runCapabilityTool(
  session: CapabilitySession,
  call: ToolCall,
): Promise<string> {
  return session.call(call.name, call.args);
}
