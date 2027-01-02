import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { agentFacts } from "../../../src/adapters/out/swipl/facts.ts";
import { PrologAgentRuleReader } from "../../../src/adapters/out/swipl/prolog-agent-rule.reader.ts";
import { ruleNames } from "../../../src/adapters/out/swipl/rules.ts";
import { RULES } from "../../definitions.ts";
import { anAgentSpec } from "../fakes/an-agent-spec.ts";

const RULES_DIR = RULES;

describe("PrologAgentRuleReader", () => {
  it("gives each fact of the spec as a text line", () => {
    const spec = anAgentSpec({ canMessage: ["planner"], web: true });
    const lines = agentFacts([spec]).map(
      (f) => `${f.name}(${f.args.join(", ")})`,
    );
    expect(new PrologAgentRuleReader(RULES_DIR).facts(spec)).toEqual(lines);
  });

  it("lists no files without a rules folder", () => {
    expect(new PrologAgentRuleReader(undefined).files()).toEqual([]);
  });

  it("lists no files for a folder that does not exist", () => {
    const missing = join(RULES_DIR, "no-such-folder");
    expect(new PrologAgentRuleReader(missing).files()).toEqual([]);
  });

  it("lists the rule files of the rules folder", () => {
    const files = new PrologAgentRuleReader(RULES_DIR).files();
    expect(files).toContain("core/reach.pl");
    expect(files).toEqual(ruleNames(RULES_DIR));
  });
});
