/** When each schedule last fired (ADR 0038), so a restart does not fire twice. */
export interface ScheduleStore {
  lastFired(name: string): string | null;
  setFired(name: string, at: string): void;
}
