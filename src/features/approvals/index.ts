// Deciding approvals (ADR 0037, 0093) as a feature module (ADR 0134):
// list_approvals and decide_approval, /api/approvals and pnpm cli approvals,
// approve and reject. The PEP (settle), decideApproval, the approvals store,
// dismissal and external grant|revoke stay in core.
import { defineFeature } from "../adapter-types.ts";
import { APPROVALS_CLI } from "./adapters/cli.ts";
import { APPROVALS_EXTERNAL } from "./adapters/mcp.ts";
import { approvalRoutes } from "./adapters/route.ts";

export const approvals = defineFeature({
  id: "approvals",
  routes: approvalRoutes,
  cli: APPROVALS_CLI,
  external: APPROVALS_EXTERNAL,
});
