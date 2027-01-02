import { expect, it } from "vitest";
import {
  parse,
  runOptions,
  serveOptions,
} from "../src/adapters/in/cli/arguments.ts";

it("reads --channel-tool as a list of ids for run and serve", () => {
  for (const options of [runOptions, serveOptions]) {
    const read = (argv: string[]) => options(parse(argv).values);
    expect(read(["x", "--channel-tool", "lead,planner"])).toMatchObject({
      channelTool: ["lead", "planner"],
    });
    expect(read(["x", "--channel-tool", "*"])).toMatchObject({
      channelTool: ["*"],
    });
    expect(read(["x", "--channel-tool", "none"])).toMatchObject({
      channelTool: [],
    });
    expect(read(["x"])).not.toHaveProperty("channelTool");
  }
});
