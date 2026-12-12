// CLI entry point: `pnpm cli <command>`. See src/adapters/cli/main.ts for commands and options.
import { existsSync } from "node:fs";
import { stopAllProcesses } from "../adapters/claude/process.ts";
import { main } from "../adapters/cli/main.ts";
import { wireFeatures } from "./features.ts";

if (existsSync(".env")) process.loadEnvFile(".env");
wireFeatures();

// Ctrl-C or SIGTERM stops running `claude` children before exiting: a child
// left behind keeps working (its hooks then fail closed) and races the replay.
for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => {
    stopAllProcesses();
    process.exit(signal === "SIGINT" ? 130 : 143);
  });
}

process.exitCode = await main(process.argv.slice(2));
