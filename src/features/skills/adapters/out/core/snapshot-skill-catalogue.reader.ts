// The catalogue of the saved skills: one snapshot in memory, read again only
// when the repository's revision changes. A gate decision asks for the
// revision, so neither method throws.
import type {
  CatalogueMiss,
  CatalogueSkill,
  SkillCatalogueReader,
} from "../../../../../core/agent/ports/out/skill-catalogue.reader.ts";
import {
  type PublishedSkillVersion,
  resolveSkill,
} from "../../../domain/model/skill-catalogue.ts";
import type { SkillRepository } from "../../../ports/out/skill.repository.ts";

type Snapshot = {
  readonly revision: number;
  readonly versions: readonly PublishedSkillVersion[];
};

export class SnapshotSkillCatalogueReader implements SkillCatalogueReader {
  private snapshot: Snapshot | null = null;
  /** Why the last read failed; null when it did not. */
  private failure: string | null = null;

  constructor(
    private readonly skills: Pick<SkillRepository, "revision" | "published">,
    private readonly warn: (message: string) => void = console.warn,
  ) {}

  revision(): string {
    const snapshot = this.current();
    return snapshot ? String(snapshot.revision) : "unavailable";
  }

  resolve(ref: string): CatalogueSkill | CatalogueMiss {
    const snapshot = this.current();
    if (snapshot) return resolveSkill(snapshot.versions, ref);
    return {
      kind: "unavailable",
      problem: `The skills cannot be read: ${this.failure}`,
    };
  }

  /** The snapshot of now, or the last one that could be read. */
  private current(): Snapshot | null {
    try {
      // The revision first: a write in between is then read on the next call.
      const revision = this.skills.revision();
      if (this.snapshot?.revision !== revision) {
        this.snapshot = { revision, versions: this.skills.published() };
      }
      this.failure = null;
    } catch (e) {
      const first = this.failure === null;
      this.failure = e instanceof Error ? e.message : String(e);
      if (first) this.warn(`skills: cannot be read: ${this.failure}`);
    }
    return this.snapshot;
  }
}
