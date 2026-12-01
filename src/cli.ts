// CLI entry point. Commands arrive in E6 (docs/plan/iteration-1/E6-cli-and-agents.md).

export const USAGE = `usage: pnpm cli <command>

commands (not implemented yet):
  send <agent> "<body>"   enqueue a message from the human
  run [--once]            run agent turns
  log                     show messages and gate decisions`;

console.log(USAGE);
