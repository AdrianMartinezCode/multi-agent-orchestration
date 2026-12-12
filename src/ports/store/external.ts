// Named outside callers `external:<name>` with lasting tokens (ADR 0066).

export type External = {
  name: string;
  createdAt: string;
  lastSeenAt?: string;
  /** Whether it may decide approvals in its task trees (ADR 0093). */
  canApprove: boolean;
};

export interface ExternalStore {
  /** Creates the caller and returns its token, which is never shown again. Throws if the name is taken or invalid. */
  add(
    name: string,
    opts?: { canApprove?: boolean },
  ): { external: External; token: string };
  get(name: string): External | null;
  /** Only the CLI calls this. False when there is no such caller. */
  setCanApprove(name: string, on: boolean): boolean;
  list(): External[];
  /** Whether a caller was removed. */
  remove(name: string): boolean;
  /** The caller a token belongs to, marking it seen; null for an unknown token. */
  byToken(token: string | undefined): External | null;
}
