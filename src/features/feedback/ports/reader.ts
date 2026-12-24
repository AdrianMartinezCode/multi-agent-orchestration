// Reads the human's message after a finished task and says what rating it
// carries (ADR 0172). The one adapter calls the `claude` CLI; tests set a fake.
// The rubric and the checks on the answer are in ../app/reader.ts.

/** What the reader may answer; `none` is the default. */
export const READ_RATINGS = ["good", "mixed", "bad", "none"] as const;
export type ReadRating = (typeof READ_RATINGS)[number];

/** A finished task the message may be about. */
export type Candidate = {
  id: string;
  /** What was asked, as the task's summary. */
  request: string;
  /** What came back, as the task's summary. */
  result: string;
};

export type ReaderInput = {
  /** The human's own message. */
  text: string;
  /** The tasks the message may react to, newest first. */
  candidates: Candidate[];
  /** The model alias passed to the CLI (`haiku`, `sonnet`). */
  model: string;
};

/** An answer that passed the checks in ../app/reader.ts. */
export type Reading = {
  /** One of the candidates, or null when unclear. */
  task: string | null;
  rating: ReadRating;
  /** What the human wants next time. */
  lesson: string | null;
  /** The words of the message the rating was read from. */
  quote: string | null;
};

export type ReaderOutput = {
  /** Null when the call failed or the answer was discarded. */
  reading: Reading | null;
  /** What the call cost, when known. */
  costUsd: number | null;
};

export interface ReactionReader {
  /** Never throws. */
  read(input: ReaderInput): Promise<ReaderOutput>;
}
