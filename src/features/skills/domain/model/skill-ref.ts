// A skill's name, and the reference an agent lists it by:
// `[shared:][<plugin>.]<name>[@<version>]` (docs/plan/skill-store/epics.md,
// "Resolving a name").

export type SkillRef = {
  readonly shared: boolean;
  readonly plugin: string | null;
  readonly name: string;
  /** Null for the published version. */
  readonly version: number | null;
};

const NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const NAME_MAX = 64;

const REF =
  /^(?<shared>shared:)?(?:(?<plugin>[a-z0-9-]+)\.)?(?<name>[a-z0-9-]+)(?:@(?<version>[1-9]\d*))?$/;

/** Lowercase letters, digits and single hyphens, at most 64. */
export function isSkillName(name: string): boolean {
  return name.length <= NAME_MAX && NAME.test(name);
}

/** The reference that `text` writes, or null. */
export function readSkillRef(text: string): SkillRef | null {
  const parts = REF.exec(text)?.groups;
  const name = parts?.["name"];
  if (!parts || name === undefined || !isSkillName(name)) return null;
  const version =
    parts["version"] === undefined ? null : Number(parts["version"]);
  if (version !== null && !Number.isSafeInteger(version)) return null;
  return {
    shared: parts["shared"] !== undefined,
    plugin: parts["plugin"] ?? null,
    name,
    version,
  };
}
