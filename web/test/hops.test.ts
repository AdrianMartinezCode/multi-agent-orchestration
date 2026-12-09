import { describe, expect, it } from "vitest";
import type { ChatItem } from "../src/chat.ts";
import { lapse } from "../src/format.ts";
import { groupHops, handoffText } from "../src/rows.ts";
import type { StoredMessage } from "../src/wire.ts";

const msg = (id: number, from: string, to: string, team?: string) => {
  const message: StoredMessage = {
    id: `m${id}`,
    thread: "t1",
    from,
    to,
    kind: "tell",
    body: `body ${id}`,
    hops: 1,
    createdAt: `2026-12-01T10:00:0${id}.000Z`,
    status: "done",
    attempts: 1,
    ...(team && { team }),
  };
  return message;
};
const link = (id: number, from: string, to: string): ChatItem => {
  const message = msg(id, from, to);
  return {
    key: id,
    kind: "link",
    row: { type: "message", at: message.createdAt, message },
    pair: { a: from, b: to },
  };
};
const bubble = (id: number): ChatItem => {
  const message = msg(id, "human", "lead");
  return { key: id, kind: "row", row: { type: "message", at: "", message } };
};

describe("groupHops", () => {
  it("collapses consecutive handoffs into one group, keeping the others", () => {
    const items = [
      bubble(0),
      link(1, "lead", "designer"),
      link(2, "lead", "evaluator"),
      link(3, "lead", "designer"),
      bubble(4),
    ];
    const out = groupHops(items);
    expect(out.map((i) => i.kind)).toEqual(["row", "hops", "row"]);
    const group = out[1];
    expect(group?.kind === "hops" && group.items.map((i) => i.key)).toEqual([
      1, 2, 3,
    ]);
    // The group is keyed by its first row.
    expect(group?.key).toBe(1);
  });

  it("leaves a single handoff as it is", () => {
    const out = groupHops([bubble(0), link(1, "lead", "designer"), bubble(2)]);
    expect(out.map((i) => i.kind)).toEqual(["row", "link", "row"]);
  });

  it("makes two groups when another row comes between", () => {
    const out = groupHops([
      link(1, "a", "b"),
      link(2, "a", "c"),
      bubble(3),
      link(4, "a", "b"),
      link(5, "a", "c"),
    ]);
    expect(out.map((i) => i.kind)).toEqual(["hops", "row", "hops"]);
  });

  it("groups six handoffs into one", () => {
    const six = [1, 2, 3, 4, 5, 6].map((n) => link(n, "lead", `a${n}`));
    const out = groupHops(six);
    expect(out).toHaveLength(1);
    expect(out[0]?.kind === "hops" && out[0].items).toHaveLength(6);
  });
});

describe("handoffText", () => {
  it("names who handed off to whom, each once, and counts the handoffs", () => {
    const items = [
      link(1, "ui-lead", "ui-designer"),
      link(2, "ui-lead", "ux-evaluator"),
      link(3, "ui-lead", "ui-designer"),
    ] as (ChatItem & { kind: "link" })[];
    expect(handoffText(items, (m) => m.to)).toBe(
      "ui-lead handed off to ui-designer, ux-evaluator · 3 handoffs",
    );
  });
});

describe("lapse", () => {
  it("writes a duration as seconds or minutes and seconds", () => {
    expect(lapse(8_400)).toBe("8s");
    expect(lapse(72_000)).toBe("1m 12s");
    expect(lapse(120_000)).toBe("2m");
    expect(lapse(3_725_000)).toBe("1h 2m");
  });
});
