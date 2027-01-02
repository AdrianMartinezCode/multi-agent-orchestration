// One real run of a capability's MCP server, no model: start it as a native
// turn would, list its tools and call one. `pnpm smoke:capability [url]`
// opens the URL in the browser capability and prints the page snapshot.
import { join } from "node:path";
import { CapabilitySession } from "../src/adapters/out/capabilities/session.ts";

const url = process.argv[2] ?? "data:text/html,<h1>capability smoke</h1>";
const session = await CapabilitySession.open({
  id: "smoke",
  dir: join(process.cwd(), "agentbus", "agents", "smoke"),
  capabilities: [
    {
      name: "browser",
      options: { origins: [], blockedOrigins: [], headless: true },
    },
  ],
});
try {
  console.log(
    `${session.specs.length} tools: ${session.specs.map((t) => t.name).join(", ")}`,
  );
  console.log(await session.call("mcp__browser__browser_navigate", { url }));
  console.log(await session.call("mcp__browser__browser_take_screenshot", {}));
  console.log(await session.call("mcp__browser__browser_snapshot", {}));
  console.log(
    await session.call("mcp__browser__browser_evaluate", {
      function: "() => document.title + location.href",
    }),
  );
} finally {
  await session.close();
}
