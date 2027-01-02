export class GetSkillQuery {
  constructor(
    /** An id, or a reference: `name`, `shared:<plugin>.<name>`, `name@3`. */
    readonly ref: string,
    /** Else the reference's, else the published one, else the latest. */
    readonly version?: number,
  ) {}
}
