// The Stop hook entry `external hook <name>` prints (ADR 0118).

/** The hook's timeout; Claude Code enforces it on `asyncRewake` hooks. */
export const HOOK_TIMEOUT_SECONDS = 86_400;

/** The Stop hook entry `external hook <name>` prints for ~/.claude/settings.json. */
export function hookEntry(
  name: string,
  port: number,
  cwd = process.cwd(),
  node = process.execPath,
) {
  return {
    hooks: {
      Stop: [
        {
          hooks: [
            {
              type: "command",
              command: `cd '${cwd}' && exec '${node}' node_modules/tsx/dist/cli.mjs src/cli.ts wait-notices ${name} --port ${port}`,
              async: true,
              asyncRewake: true,
              timeout: HOOK_TIMEOUT_SECONDS,
            },
          ],
        },
      ],
    },
  };
}
