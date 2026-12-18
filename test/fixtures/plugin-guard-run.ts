// Run by test/plugin-code-tsx.test.ts under `node --import tsx`, the way the
// server runs: loads a plugin agent's code the way the server does and prints
// the outcome as one JSON line. argv: <plugin root as JSON> <plugin id> <agent dir>
import { loadPluginAgentCode } from "../../src/adapters/definitions/plugin-snapshot.ts";

const [rootJson, pluginId, agentDir] = process.argv.slice(2) as [
  string,
  string,
  string,
];
try {
  const code = await loadPluginAgentCode(
    JSON.parse(rootJson),
    pluginId,
    agentDir,
  );
  console.log(JSON.stringify({ ok: true, tools: [...code.tools.keys()] }));
} catch (err) {
  console.log(JSON.stringify({ ok: false, error: (err as Error).message }));
}
