import { describe, expect, it } from "vitest";
import type { FailureRow, Row } from "../src/model.ts";
import { foldRetries, MAX_ATTEMPTS, retryText } from "../src/retries.ts";

const fail = (over: Partial<FailureRow> = {}): FailureRow => ({
  type: "failure",
  at: "2026-12-01T10:00:00.000Z",
  agent: "researcher",
  messageId: "m1",
  status: "released",
  error: "boom",
  ...over,
});
const turn = (messageId: string): Row => ({
  type: "turn",
  at: "2026-12-01T10:00:00.000Z",
  turn: { agent: "researcher", messageId, outputText: "x", toolCalls: [] },
});

describe("foldRetries", () => {
  it("allows three attempts", () => {
    expect(MAX_ATTEMPTS).toBe(3);
  });

  it("folds released rows of one message into one row with the last error", () => {
    const rows = foldRetries([
      fail({ error: "first" }),
      fail({ error: "second" }),
    ]);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      type: "failure",
      messageId: "m1",
      attempt: 2,
      of: 3,
      error: "second",
    });
  });

  it("keeps the fold where the first of the group was and the order of the rest", () => {
    const before = turn("a");
    const after = turn("b");
    const failed = fail({ messageId: "m2", status: "failed" });
    const rows = foldRetries([
      before,
      fail(),
      failed,
      fail({ error: "again" }),
      after,
    ]);
    expect(rows).toHaveLength(4);
    expect(rows[0]).toBe(before);
    expect(rows[1]).toMatchObject({ messageId: "m1", attempt: 2, of: 3 });
    expect(rows[2]).toBe(failed);
    expect(rows[3]).toBe(after);
  });

  it("folds different messages separately", () => {
    const rows = foldRetries([
      fail({ messageId: "m1" }),
      fail({ messageId: "m2" }),
      fail({ messageId: "m1" }),
    ]);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ messageId: "m1", attempt: 2 });
    expect(rows[1]).toMatchObject({ messageId: "m2", attempt: 1 });
  });
});

describe("retryText", () => {
  it("says which attempt it is, with paths shortened", () => {
    expect(
      retryText(
        fail({
          attempt: 2,
          of: 3,
          error: "workspace /home/amart/x/y/z is not a git repository",
        }),
      ),
    ).toBe(
      "researcher is retrying (2 of 3): workspace …/y/z is not a git repository",
    );
  });

  it("counts from 1 when the attempt is unknown", () => {
    expect(retryText(fail({ of: 3, error: "boom" }))).toBe(
      "researcher is retrying (1 of 3): boom",
    );
  });

  it("says released when there is no error", () => {
    const { error: _, ...row } = fail({ attempt: 1, of: 3 });
    expect(retryText(row)).toBe("researcher is retrying (1 of 3): released");
  });
});
