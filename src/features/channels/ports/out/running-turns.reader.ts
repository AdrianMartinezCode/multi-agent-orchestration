/** Which tasks have a turn running now. */
export interface RunningTurnsReader {
  /** Whether a turn of the task's thread runs: a working task may have none. */
  runsTurn(taskId: string): boolean;
}
