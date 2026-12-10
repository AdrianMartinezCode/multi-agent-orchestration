import type { BaseContext, Interceptor } from "../chain/types.ts";
import type { GateResult, ToolCall } from "../types.ts";

/** A frontmatter key a feature adds to `agent.md`. */
export type FieldSpec = {
  key: string;
  type: "string" | "boolean" | "number" | "string[]";
};

/** One Prolog fact, as text (`handles_feedback(lead)`). */
export type Fact = string;

/** A schema step with its global `user_version` number. */
export type Migration = { version: number; up: (db: unknown) => void };

/** A `pnpm cli` subcommand a feature adds. */
export type CliCommand = {
  name: string;
  run: (args: string[]) => Promise<void> | void;
};

/** A tool a feature offers agents; `execute` runs only after the chain allows it. */
export type FeatureTool = {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  toAction: (call: ToolCall) => { action: unknown } | { error: string };
  prepare?: (
    action: unknown,
    ctx: unknown,
  ) => { action: unknown } | { error: string };
  facts?: (action: unknown, ctx: unknown) => Record<string, unknown>;
  execute: (action: unknown, ctx: unknown, decision: GateResult) => string;
};

/** One feature module: everything it adds, listed in `registry.ts` (ADR 0128). */
export type Feature = {
  id: string;
  tools?: FeatureTool[];
  interceptors?: Interceptor<BaseContext>[];
  frontmatter?: FieldSpec[];
  facts?: (ctx: unknown) => Fact[];
  /** The predicate names `facts` may assert; unique across features. */
  factNames?: string[];
  migrations?: Migration[];
  routes?: (app: unknown, deps: unknown) => void;
  cli?: CliCommand[];
  /** Tools also offered on `/mcp/external`. */
  external?: FeatureTool[];
  dependsOn?: string[];
};

export const defineFeature = (f: Feature): Feature => f;
