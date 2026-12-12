// `pnpm cli mcp-stdio <name>` (ADR 0072): the agentbus task tools over stdio
// for clients that only start local commands, such as Claude Desktop.
// stdout carries the protocol, so this never prints to it.
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { isSessionId } from "../../core/app/notices.ts";
import { runStdioBridge } from "../mcp/stdio-bridge.ts";

/** Where `external add <name> --save` keeps a caller's token. */
export const tokenFile = (name: string) =>
  join("data", "externals", `${name}.token`);

/** Writes the token readable by the owner only. */
export function saveToken(name: string, token: string): string {
  const path = tokenFile(name);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${token}\n`, { mode: 0o600 });
  chmodSync(path, 0o600);
  return path;
}

export async function mcpStdio(name: string, port: number): Promise<void> {
  let token: string;
  try {
    token = readFileSync(tokenFile(name), "utf8").trim();
  } catch {
    throw new Error(
      `no token at ${tokenFile(name)}: run \`pnpm cli external add ${name} --save\` first`,
    );
  }
  const transport = new StdioServerTransport();
  const closed = new Promise<void>((resolve) => {
    transport.onclose = resolve;
    process.stdin.once("end", resolve);
  });
  // A session id from Claude Code; anything malformed is left out (ADR 0118).
  const session = process.env.CLAUDE_CODE_SESSION_ID;
  await runStdioBridge(
    {
      url: `http://127.0.0.1:${port}`,
      token,
      ...(session && isSessionId(session) && { session }),
    },
    transport,
  );
  process.stderr.write(
    `agentbus stdio bridge for external:${name} → http://127.0.0.1:${port}\n`,
  );
  await closed;
}
