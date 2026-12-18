// The argument helpers both plugin tool sets share: the outside sessions'
// (`mcp.ts`) and the agents' (`tools.ts`, ADR 0160). Refusals are `TaskError`s,
// which each side shows as its own error text.
import { isAbsolute } from "node:path";
import { TaskError } from "../../../core/app/task-service.ts";
import { PluginError } from "../domain/plugin.ts";

export const bad = (message: string): never => {
  throw new TaskError(message, "bad_request");
};

/** A required string argument. */
export function text(args: Record<string, unknown>, key: string): string {
  const v = args[key];
  if (typeof v !== "string" || v.trim() === "") {
    return bad(`${key} is required and must be a non-empty string`);
  }
  return v;
}

/** An optional string argument. */
export function optionalText(
  args: Record<string, unknown>,
  key: string,
): string | undefined {
  const v = args[key];
  if (v === undefined) return undefined;
  if (typeof v !== "string" || v.trim() === "") {
    return bad(`${key} must be a non-empty string`);
  }
  return v;
}

/** An absolute path: a session knows its own, and the server's working folder means nothing to it. */
export function absolute(args: Record<string, unknown>, key: string): string {
  const v = text(args, key);
  if (!isAbsolute(v)) bad(`${key} must be an absolute path, got '${v}'`);
  return v;
}

/** A use case's refusal as the tool's error text. */
export function refusing<T>(run: () => T): T {
  try {
    return run();
  } catch (e) {
    if (e instanceof PluginError) throw new TaskError(e.message, "bad_request");
    throw e;
  }
}
