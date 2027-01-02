/** The version of a skill that a reference means, without its files. */
export type CatalogueSkill = {
  readonly skillId: string;
  readonly name: string;
  readonly version: number;
  readonly description: string;
  readonly contentHash: string;
};

/**
 * `absent`: the store has no published skill of that name. `refused`: it has
 * one, and the reference may not be used. `unavailable`: it cannot be read.
 */
export type CatalogueMiss = {
  readonly kind: "unavailable" | "absent" | "refused";
  readonly problem: string;
};

/** The published skills, as agent definitions are loaded from them. */
export interface SkillCatalogueReader {
  /** Another text when the skills change. Never throws. */
  revision(): string;
  /** Never throws. */
  resolve(ref: string): CatalogueSkill | CatalogueMiss;
}
