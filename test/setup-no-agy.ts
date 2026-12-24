// No test may reach a real `agy`: a stub that always fails comes first on PATH,
// for this process and every process it starts.
import { delimiter, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const stubs = join(
  dirname(fileURLToPath(import.meta.url)),
  "fixtures",
  "no-agy",
);
process.env.PATH = `${stubs}${delimiter}${process.env.PATH ?? ""}`;
