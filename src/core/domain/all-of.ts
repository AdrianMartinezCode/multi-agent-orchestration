/**
 * A runtime list of every member of the union `T`: a member missing from the
 * list, or one `T` does not have, fails the typecheck. Compile-time only.
 */
export const allOf =
  <T extends string>() =>
  <const L extends readonly T[]>(
    list: L & ([Exclude<T, L[number]>] extends [never] ? unknown : never),
  ): L =>
    list;
