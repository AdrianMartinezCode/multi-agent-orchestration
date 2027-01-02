/** The turns of a task: whether one runs, and which attempt one is. */
export interface RunningTurnsReader {
  /** Whether a turn of the task's thread runs: a working task may have none. */
  runsTurn(taskId: string): boolean;
  /** How often a message of the task's thread was claimed; 0 when unknown. */
  attemptOf(taskId: string, messageId: string): number;
}
