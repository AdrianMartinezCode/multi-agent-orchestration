export class ArchiveSkillCommand {
  constructor(
    readonly name: string,
    /** Archives the skill; restores it otherwise. */
    readonly archive: boolean,
    /** May be left out while one scope alone holds the name. */
    readonly scope?: string,
  ) {}
}
