// Held-out eval cases live outside every checkout, in
// `<data>/evals-holdout/<target>/<case>.md` (ADR 0162 §4, amended by ADR 0167).
// The target folder is the id verbatim (`scout`, `team:evals`, `acme.helper`).
// A search over `agents/` or `teams/` cannot reach them; the runner reads them here.
import { join } from "node:path";
import { HOLDOUT_FOLDER } from "../domain/case.ts";
import { type CaseLoad, loadCaseFiles, subfolders } from "./cases.ts";

/** The held-out cases under `<dataDir>/evals-holdout/`; an error for each file that is not a case. */
export function loadHoldout(dataDir: string): CaseLoad {
  const load: CaseLoad = { cases: [], errors: [] };
  const root = join(dataDir, HOLDOUT_FOLDER);
  for (const target of subfolders(root)) {
    loadCaseFiles(join(root, target), { target, heldout: true }, load);
  }
  return load;
}
