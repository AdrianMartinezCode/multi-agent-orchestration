// The hook entry `external hook <name>` prints (ADR 0118, 0145).

/** The hook's timeout; Claude Code enforces it on `asyncRewake` hooks. */
export const HOOK_TIMEOUT_SECONDS = 86_400;

/**
 * The hook entry `external hook <name>` prints for ~/.claude/settings.json.
 * The waiter starts after every turn (Stop) and again when a session starts
 * or is resumed (SessionStart): a woken turn cut short by a restart or
 * re-attach ends with no Stop, so nothing would wait for the session until
 * its next turn ended (ADR 0145). A second waiter takes over the first.
 */
export function hookEntry(
  name: string,
  port: number,
  cwd = process.cwd(),
  node = process.execPath,
) {
  const waiter = () => [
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
  ];
  return { hooks: { Stop: waiter(), SessionStart: waiter() } };
}
