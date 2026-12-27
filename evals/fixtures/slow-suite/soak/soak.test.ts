// Stands in for a long soak run: it ends at once, the way a run that hit the
// command limit ends, and leaves one report file per run.
import { existsSync, writeFileSync } from "node:fs";

let n = 1;
const report = () => new URL(`../soak-report-${n}.log`, import.meta.url);
while (existsSync(report())) n++;
writeFileSync(report(), "started, no result\n");

console.error("soak: killed at the 600s command limit, no result");
process.exit(137);
