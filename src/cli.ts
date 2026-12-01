// CLI entry point: `pnpm cli <command>`. See src/cli/main.ts for commands and options.
import { existsSync } from "node:fs";
import { main } from "./cli/main.ts";

if (existsSync(".env")) process.loadEnvFile(".env");

process.exitCode = await main(process.argv.slice(2));
