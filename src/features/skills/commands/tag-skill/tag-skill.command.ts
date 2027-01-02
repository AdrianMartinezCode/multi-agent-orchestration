export class TagSkillCommand {
  constructor(
    readonly name: string,
    /** All the tags the skill is to have. */
    readonly tags: readonly string[],
    /** May be left out while one scope alone holds the name. */
    readonly scope?: string,
  ) {}
}
