import { useCallback, useContext, useEffect, useRef, useState } from "react";
import { api } from "../../api.ts";
import {
  type EvalLabellingItem,
  type EvalLabellingSettings,
  type EvalLabellingState,
  judgeCalibrated,
  stamp,
} from "../../evals.ts";
import { OpenRouteContext } from "../../hooks/openRoute.ts";
import { useFetched } from "../../hooks/useFetched.ts";
import type { Route } from "../../route.ts";
import { RouteLink } from "../RouteLink.tsx";
import { CalibrationStrip } from "./CalibrationStrip.tsx";
import { ErrorBox } from "./ErrorBox.tsx";
import { LabellerBar } from "./LabellerBar.tsx";
import { LabelRow } from "./LabelRow.tsx";
import { type ItemProps, keyOf, LABELLER, type Verdict } from "./labelItem.tsx";
import { NeedsYouCard } from "./NeedsYouCard.tsx";
import { labelsRoute, readState, StateFilter } from "./StateFilter.tsx";

/** A label waits this long before it is sent, so Undo is real. */
export const UNDO_MS = 10_000;
/** Needs-you cards show this many at a time, the other lists of one state 50. */
const CARDS = 20;
const ROWS = 50;
/** Under All, the queued and the labelled show only their first few. */
const FEW = 5;
/** The most items the API gives in one answer. */
const MOST = 200;

/**
 * A label made here: waiting for its Undo, on the server since `seq`, or
 * skipped. `needy` says it took an item off what needs the human.
 */
type Mark =
  | { kind: "label"; verdict: Verdict; needy: boolean }
  | { kind: "sent"; seq: number; needy: boolean }
  | { kind: "gone" };

type Props = {
  query: Record<string, string> | undefined;
  nameOf: (target: string) => string;
  onRoute: (r: Route) => void;
  /** Called with the items that need the human, whenever it changes (the nav shows it). */
  onWaiting?: (n: number) => void;
  /** Called when a label has reached the server, or failed to. */
  onSent?: () => void;
};

/** The first `count` items of one state, `size` to a request. */
async function read(
  state: EvalLabellingState,
  rubric: string | undefined,
  count: number,
  size: number,
) {
  const pages = await Promise.all(
    Array.from({ length: Math.ceil(count / size) }, (_, i) =>
      api.evalLabelling({
        state,
        rubric,
        limit: Math.min(size, count - i * size),
        offset: i * size,
      }),
    ),
  );
  const [first] = pages as [(typeof pages)[number]];
  return { ...first, items: pages.flatMap((p) => p.items) };
}

/**
 * Keeps the pinned items (focused, open, or waiting for Undo) where they were
 * on screen, whatever the refetch says about them.
 */
function hold(
  next: EvalLabellingItem[],
  before: EvalLabellingItem[],
  pinned: Set<string>,
) {
  const held = before.filter((i) => pinned.has(keyOf(i)));
  const out = next.filter((i) => !held.some((h) => keyOf(h) === keyOf(i)));
  for (const h of held) {
    const now = next.find((i) => keyOf(i) === keyOf(h));
    const place = before.filter((i) => i.state === h.state).indexOf(h);
    const there = out.filter((i) => i.state === h.state)[place];
    out.splice(
      there ? out.indexOf(there) : out.length,
      0,
      now?.state === h.state ? now : h,
    );
  }
  return out;
}

/**
 * `/evals/labels`: every judged item by where it stands under automatic
 * labelling, what needs the human first. P, F and (on cards) S act on the
 * focused item. A label is sent after 10 s, so Undo takes it back. The API
 * cannot take a label back, so whatever still waits is sent when the page is
 * hidden or closed (a `keepalive` request outlives it) and when the page is
 * left: no label is lost.
 */
export function LabelQueue({
  query,
  nameOf,
  onRoute,
  onWaiting,
  onSent,
}: Props) {
  const open = useContext(OpenRouteContext);
  const state = readState(query?.state);
  const rubric = query?.rubric;
  const view = `${state ?? "all"}:${rubric ?? "all"}`;
  const [shown, setShown] = useState({ view, cards: CARDS, pages: 1 });
  const { cards, pages } =
    shown.view === view ? shown : { cards: CARDS, pages: 1 };
  const [tries, setTries] = useState(0);
  const [marks, setMarks] = useState<Record<string, Mark>>({});
  const [failed, setFailed] = useState<Record<string, string>>({});
  const [saved, setSaved] = useState<{
    seq: number;
    settings: EvalLabellingSettings;
  } | null>(null);
  /** Counts the changes made here: a fetch that started later includes them. */
  const seq = useRef(0);
  const [reload, setReload] = useState(0);

  const { data, error } = useFetched(async () => {
    const at = seq.current;
    const all = state === undefined;
    const cardsOf = (s: EvalLabellingState) => read(s, rubric, cards, MOST);
    const rowsOf = (s: EvalLabellingState) =>
      read(s, rubric, all ? FEW : pages * ROWS, all ? FEW : ROWS);
    const lists = all
      ? [
          cardsOf("needs_human"),
          cardsOf("failed"),
          read("working", rubric, MOST, MOST),
          rowsOf("queued"),
          rowsOf("labelled"),
        ]
      : [
          state === "needs_human" || state === "failed"
            ? cardsOf(state)
            : rowsOf(state),
        ];
    const [answers, rows, total] = await Promise.all([
      Promise.all(lists),
      api.evalCalibration(),
      // The nav counts every rubric, so a filtered page reads them too.
      rubric ? api.evalLabelling({ limit: 1 }) : null,
    ]);
    const [first] = answers as [(typeof answers)[number]];
    return {
      seq: at,
      at: new Date().toISOString(),
      view,
      state,
      rubric,
      first,
      total: total?.counts ?? first.counts,
      items: answers.flatMap((a) => a.items),
      rows,
    };
  }, `evals-labels:${view}:${cards}:${pages}:${tries}:${reload}`);

  const list = useRef<HTMLDivElement>(null);
  const [focused, setFocused] = useState<string | null>(null);
  const [opened, setOpened] = useState<Set<string>>(new Set());
  const [goTo, setGoTo] = useState<{ key: string } | null>(null);
  const before = useRef<{ view: string; items: EvalLabellingItem[] }>({
    view,
    items: [],
  });
  const pending = useRef(
    new Map<
      string,
      {
        timer: ReturnType<typeof setTimeout>;
        item: EvalLabellingItem;
        v: Verdict;
        needy: boolean;
      }
    >(),
  );

  const tell = useRef({ onWaiting, onSent });
  tell.current = { onWaiting, onSent };

  /**
   * A saved item leaves its place: focus inside it would drop to the page, so it
   * goes to the next item, the one before, or the state filter.
   */
  const leave = useCallback((key: string) => {
    const root = list.current;
    const items = Array.from(
      root?.querySelectorAll<HTMLElement>("[data-key]") ?? [],
    );
    const at = items.findIndex((el) => el.dataset.key === key);
    if (items[at]?.contains(document.activeElement)) {
      const to =
        items[at + 1] ??
        items[at - 1] ??
        root?.querySelector<HTMLElement>(".ev-states [aria-current]");
      to?.focus();
    }
    // Its open "Why" goes with it, so it no longer pins anything.
    setOpened((s) => new Set([...s].filter((k) => k !== key)));
  }, []);

  const send = useCallback(
    (
      item: EvalLabellingItem,
      verdict: Verdict,
      needy: boolean,
      keepalive = false,
    ) => {
      const key = keyOf(item);
      api
        .evalLabel(
          { taskId: item.taskId, rubric: item.rubric, verdict },
          keepalive,
        )
        .then(() => {
          leave(key);
          seq.current += 1;
          const sent: Mark = { kind: "sent", seq: seq.current, needy };
          setMarks((m) => ({ ...m, [key]: sent }));
          setReload((n) => n + 1);
        })
        .catch((e: unknown) => {
          setMarks(({ [key]: _, ...rest }) => rest);
          setFailed((f) => ({
            ...f,
            [key]: e instanceof Error ? e.message : String(e),
          }));
        })
        .finally(() => tell.current.onSent?.());
    },
    [leave],
  );

  // What still waits for its 10 s is sent when the page is hidden or closed, and
  // when the page is left. Each label is sent once: the timer is cleared first.
  useEffect(() => {
    const waiting = pending.current;
    const flush = () => {
      for (const { timer, item, v, needy } of waiting.values()) {
        clearTimeout(timer);
        send(item, v, needy, true);
      }
      waiting.clear();
    };
    const onHide = () => {
      if (document.visibilityState === "hidden") flush();
    };
    window.addEventListener("pagehide", flush);
    document.addEventListener("visibilitychange", onHide);
    return () => {
      window.removeEventListener("pagehide", flush);
      document.removeEventListener("visibilitychange", onHide);
      flush();
    };
  }, [send]);

  /** The mark that still says something the data does not. */
  const markOf = (key: string): Mark | undefined => {
    const m = marks[key];
    return m?.kind === "sent" && data && m.seq <= data.seq ? undefined : m;
  };

  // The nav's count: what needs the human, less what was labelled here.
  const undecided = data
    ? data.total.needs_human +
      data.total.failed -
      Object.keys(marks).filter((key) => {
        const m = markOf(key);
        return m !== undefined && m.kind !== "gone" && m.needy;
      }).length
    : null;
  useEffect(() => {
    if (undecided !== null) tell.current.onWaiting?.(Math.max(0, undecided));
  }, [undecided]);

  // Only a growing "Needs you" is announced.
  const [news, setNews] = useState("");
  const needed = useRef<{ rubric: string | undefined; n: number } | null>(null);
  useEffect(() => {
    if (!data) return;
    const n = data.first.counts.needs_human;
    const last = needed.current;
    if (last && last.rubric === data.rubric && n > last.n) {
      const more = n - last.n;
      setNews(`${more} more item${more === 1 ? " needs" : "s need"} you.`);
    }
    needed.current = { rubric: data.rubric, n };
  }, [data]);

  // Focus follows a decision to the next item, or back to an undone one.
  useEffect(() => {
    if (goTo === null) return;
    const items = list.current?.querySelectorAll<HTMLElement>("[data-key]");
    Array.from(items ?? [])
      .find((el) => el.dataset.key === goTo.key)
      ?.focus();
  }, [goTo]);

  if (!data) {
    return error !== "" ? (
      <ErrorBox
        what="labels"
        error={error}
        onRetry={() => setTries((n) => n + 1)}
      />
    ) : (
      <div className="ev-lb-loading" aria-busy="true">
        <p className="ev-visually-hidden">Loading labels…</p>
        <div className="ev-skeleton ev-lb-skeleton-bar" />
        {[0, 1, 2].map((i) => (
          <div key={i} className="ev-skeleton ev-lb-skeleton-row" />
        ))}
      </div>
    );
  }

  const { counts } = data.first;
  const settings =
    saved && saved.seq > data.seq ? saved.settings : data.first.settings;
  const { spentUsd } = data.first.today;
  const capped = spentUsd >= settings.dailyUsd;

  const pinned = new Set<string>(opened);
  if (focused) pinned.add(focused);
  for (const key of Object.keys(marks)) {
    if (markOf(key)?.kind === "label") pinned.add(key);
  }
  const held = hold(
    data.items,
    before.current.view === data.view ? before.current.items : [],
    pinned,
  );
  // A sent item's old copy is not kept: the next answer says where it is now.
  before.current = {
    view: data.view,
    items: held.filter((i) => markOf(keyOf(i))?.kind !== "sent"),
  };
  // Skipped and sent items are gone; a label waiting for its 10 s still shows.
  const visible = held.filter((i) => {
    const kind = markOf(keyOf(i))?.kind;
    return kind === undefined || kind === "label";
  });
  const of = (s: EvalLabellingState) => visible.filter((i) => i.state === s);
  const sections = {
    needs_human: of("needs_human"),
    failed: of("failed"),
    working: of("working"),
    queued: of("queued"),
    labelled: of("labelled"),
  };
  const ordered = Object.values(sections).flat();

  const decide = (item: EvalLabellingItem, verdict: Verdict) => {
    const key = keyOf(item);
    const needy = item.state === "needs_human" || item.state === "failed";
    const next = ordered
      .slice(ordered.indexOf(item) + 1)
      .find((i) => markOf(keyOf(i)) === undefined);
    pending.current.set(key, {
      item,
      v: verdict,
      needy,
      timer: setTimeout(() => {
        pending.current.delete(key);
        send(item, verdict, needy);
      }, UNDO_MS),
    });
    setFailed(({ [key]: _, ...rest }) => rest);
    setMarks((m) => ({ ...m, [key]: { kind: "label", verdict, needy } }));
    if (next) setGoTo({ key: keyOf(next) });
  };
  const skip = (item: EvalLabellingItem) => {
    const next = ordered[ordered.indexOf(item) + 1];
    setMarks((m) => ({ ...m, [keyOf(item)]: { kind: "gone" } }));
    if (next) setGoTo({ key: keyOf(next) });
  };
  const undo = (item: EvalLabellingItem) => {
    const key = keyOf(item);
    const p = pending.current.get(key);
    if (p) clearTimeout(p.timer);
    pending.current.delete(key);
    setMarks(({ [key]: _, ...rest }) => rest);
    setGoTo({ key });
  };

  const props = (item: EvalLabellingItem): ItemProps => {
    const key = keyOf(item);
    const mark = markOf(key);
    const judge = item.judges.at(-1);
    return {
      item,
      made: mark?.kind === "label" ? mark.verdict : null,
      error: failed[key],
      uncalibrated:
        !judge ||
        !judgeCalibrated(
          data.rows,
          item.rubric,
          judge.rubricSha,
          judge.judgeModel,
        ),
      nameOf,
      open,
      onPick: (v) => decide(item, v),
      onSkip: () => skip(item),
      onUndo: () => undo(item),
      onWhy: (isOpen) =>
        setOpened((s) => {
          if (s.has(key) === isOpen) return s;
          const next = new Set(s);
          if (isOpen) next.add(key);
          else next.delete(key);
          return next;
        }),
    };
  };

  // The rubric of the address is always an option, even with no item.
  const rubrics = [
    ...new Set([
      ...data.rows.map((r) => r.rubric),
      ...data.items.map((i) => i.rubric),
      ...(rubric ? [rubric] : []),
    ]),
  ].sort();
  const goRubric = (next: string) => {
    const { rubric: _, ...rest } = query ?? {};
    onRoute(
      labelsRoute(next === "all" ? rest : { ...rest, rubric: next }, state),
    );
  };

  const total = Object.values(counts).reduce((a, b) => a + b, 0);
  const all = data.state === undefined;
  const queuedNote = !settings.enabled
    ? "waiting: automatic labelling is off. Turn it on, or label them yourself."
    : capped
      ? "waiting: today's cap is reached."
      : "next when a slot frees up";
  const headings = {
    needs_human: `Needs you ${counts.needs_human}`,
    failed: `Failed ${counts.failed}`,
    working: `Working · ${counts.working} of ${settings.maxRunning} at once`,
    queued: `Queued ${counts.queued} · ${queuedNote}`,
    labelled: all
      ? `Labelled · latest ${Math.min(FEW, counts.labelled)} of ${counts.labelled}`
      : `Labelled ${counts.labelled}`,
  };
  const nothing = (
    <p className="ev-empty ev-card">
      <strong>Nothing needs you.</strong> {LABELLER} labels new judged tasks as
      they arrive; anything it can't decide shows up here.
    </p>
  );

  const section = (s: EvalLabellingState) => {
    const items = sections[s];
    const count = counts[s];
    if (count === 0 && items.length === 0) {
      if (s === "needs_human") return nothing;
      return all ? null : <p className="ev-empty ev-card">No {s} items.</p>;
    }
    const isCard = s === "needs_human" || s === "failed";
    const left = count - (isCard ? cards : pages * ROWS);
    return (
      <section className="ev-lb-section" key={s}>
        <h4>{headings[s]}</h4>
        <ul className="ev-queue">
          {items.map((i) =>
            isCard ? (
              <NeedsYouCard key={keyOf(i)} {...props(i)} />
            ) : (
              <LabelRow
                key={keyOf(i)}
                {...props(i)}
                waiting={!settings.enabled}
              />
            ),
          )}
        </ul>
        {isCard && left > 0 && (
          <button
            type="button"
            className="btn secondary"
            onClick={() => setShown({ view, pages, cards: cards + CARDS })}
          >
            Show {Math.min(CARDS, left)} more
          </button>
        )}
        {!isCard && !all && left > 0 && (
          <button
            type="button"
            className="btn secondary"
            onClick={() => setShown({ view, cards, pages: pages + 1 })}
          >
            Show {Math.min(ROWS, left)} more · {left} left
          </button>
        )}
        {all && (s === "queued" || s === "labelled") && count > FEW && (
          <RouteLink
            to={labelsRoute(query, s)}
            onOpen={onRoute}
            className="ev-lb-all"
          >
            Show all {count} {s}
          </RouteLink>
        )}
      </section>
    );
  };

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: it only notes which item inside has the focus
    <div
      className="ev-labels-view"
      ref={list}
      onFocus={(e) => {
        const item = (e.target as HTMLElement).closest<HTMLElement>(
          "[data-key]",
        );
        setFocused(item?.dataset.key ?? null);
      }}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) setFocused(null);
      }}
    >
      <h3 className="ev-visually-hidden">Labels</h3>
      <p className="ev-visually-hidden" role="status">
        {news}
      </p>
      {error !== "" && (
        <p className="ev-lb-cap" role="alert">
          Couldn't refresh: {error}. Showing data from {stamp(data.at)}.
        </p>
      )}
      <LabellerBar
        settings={settings}
        spentUsd={spentUsd}
        queued={counts.queued}
        onSaved={(s) => {
          seq.current += 1;
          setSaved({ seq: seq.current, settings: s });
          setReload((n) => n + 1);
        }}
      />
      <div className="ev-queue-head">
        <StateFilter query={query} counts={counts} onRoute={onRoute} />
        <label className="mx-scope">
          <span>Rubric</span>
          <select
            value={rubric ?? "all"}
            onChange={(e) => goRubric(e.target.value)}
          >
            <option value="all">All rubrics</option>
            {rubrics.map((r) => (
              <option key={r} value={r}>
                {r}
              </option>
            ))}
          </select>
        </label>
      </div>
      <CalibrationStrip
        rows={data.rows.filter((r) => !rubric || r.rubric === rubric)}
      />
      {total === 0 ? (
        <p className="ev-empty ev-card">
          <strong>Nothing to label yet.</strong> Items appear here after the
          judge reviews a finished task.
        </p>
      ) : data.state ? (
        section(data.state)
      ) : (
        <>
          {section("needs_human")}
          {section("failed")}
          {section("working")}
          {section("queued")}
          {section("labelled")}
        </>
      )}
    </div>
  );
}
