// What the memory feature stores about changes an outside session proposed to an
// agent's notes (ADR 0169). The SQLite table is `adapters/sqlite-changes.ts`;
// the feature code holds no SQL (ADR 0142).

export type ChangeOp = "edit" | "delete";

export type ChangeStatus =
  | "pending"
  | "applied"
  | "rejected"
  | "replaced"
  | "stale";

/** One proposed edit or delete of one note: the exact note and texts, nothing a retry could widen. */
export type MemoryChange = {
  id: string;
  agent: string;
  scope: "role" | "project";
  /** The project folder key; null for role notes. */
  projectKey: string | null;
  topic: string;
  noteId: string;
  op: ChangeOp;
  oldText: string;
  /** Null for a delete. */
  newText: string | null;
  proposedBy: string;
  proposedAt: string;
  status: ChangeStatus;
  decidedBy: string | null;
  decidedAt: string | null;
  reason: string | null;
};

export type NewMemoryChange = Pick<
  MemoryChange,
  | "agent"
  | "scope"
  | "projectKey"
  | "topic"
  | "noteId"
  | "op"
  | "oldText"
  | "newText"
  | "proposedBy"
>;

export interface MemoryChangeStore {
  /** Stores the proposal and marks an earlier pending one for the same agent and note `replaced`. */
  propose(c: NewMemoryChange): MemoryChange;
  get(id: string): MemoryChange | null;
  /** Pending changes, oldest first, of one agent or of all. */
  pending(agent?: string): MemoryChange[];
  /** Every change, newest first. */
  all(agent?: string): MemoryChange[];
  /** Sets the outcome of a change. */
  decide(
    id: string,
    status: Exclude<ChangeStatus, "pending">,
    by: string,
    reason?: string,
  ): MemoryChange;
}

/** What code that reads or writes changes takes. */
export type MemoryChangeRepos = { readonly memoryChanges: MemoryChangeStore };

// The feature adds its repository to the store port; core never names it.
declare module "../../../ports/store/store.ts" {
  interface FeatureRepositories extends MemoryChangeRepos {}
}
