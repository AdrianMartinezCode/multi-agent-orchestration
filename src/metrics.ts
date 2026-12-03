// What a turn used (ADR 0053): context, tokens, cost, time, and for Claude
// turns the memory and CPU of the `claude` process.

export type TurnMetrics = {
  /** The model that answered the latest call, by its name in config/models.json (ADR 0062). */
  model?: string;
  /** Tokens in the model's context after the latest reply (all input, cached or not). */
  contextTokens?: number;
  /** The model's context window, when the source says. */
  contextWindow?: number;
  /** Input tokens not read from or written to the cache, over the turn. */
  inputTokens: number;
  /** Input tokens read from or written to the prompt cache, over the turn. */
  cachedTokens: number;
  outputTokens: number;
  /** US dollars, when the source reports it. */
  costUsd?: number;
  /** From the turn's start to now, or to its end. */
  durationMs: number;
  /** Highest resident memory of the `claude` process seen (Claude turns). */
  peakRssBytes?: number;
  /** Latest resident memory of the `claude` process (Claude turns). */
  rssBytes?: number;
  /** CPU time the `claude` process used (Claude turns). */
  cpuSeconds?: number;
};

/** One model reply's token counts. */
export type ReplyUsage = {
  input: number;
  cacheRead: number;
  cacheWrite: number;
  output: number;
};

/** Collects a turn's metrics as replies, samples and the end arrive. */
export class MetricsTracker {
  private readonly started = Date.now();
  private readonly replies = new Map<string, ReplyUsage>();
  private context: number | undefined;
  private window: number | undefined;
  private totals: Omit<ReplyUsage, "cacheWrite"> | undefined;
  private cost: number | undefined;
  private duration: number | undefined;
  private peakRss: number | undefined;
  private rss: number | undefined;
  private cpu: number | undefined;
  private model: string | undefined;

  constructor(window?: number) {
    this.window = window;
  }

  /**
   * A reply's usage, keyed by reply id: a reply split over several lines is
   * counted once. `main` replies set the context; a subagent's only add tokens.
   */
  reply(id: string, usage: ReplyUsage, main: boolean): void {
    this.replies.set(id, usage);
    if (main) this.context = usage.input + usage.cacheRead + usage.cacheWrite;
  }

  /** A native call's answer (ADR 0062): which model, its window, and what it cost. */
  served(model: string, window?: number, costUsd?: number): void {
    this.model = model;
    if (window !== undefined) this.window = window;
    if (costUsd !== undefined) this.cost = (this.cost ?? 0) + costUsd;
  }

  /** The source's own totals at the end, which replace the sums of replies. */
  end(opts: {
    input?: number;
    cached?: number;
    output?: number;
    costUsd?: number;
    durationMs?: number;
    contextWindow?: number;
  }): void {
    if (opts.input !== undefined && opts.output !== undefined) {
      this.totals = {
        input: opts.input,
        cacheRead: opts.cached ?? 0,
        output: opts.output,
      };
    }
    if (opts.costUsd !== undefined) this.cost = opts.costUsd;
    if (opts.durationMs !== undefined) this.duration = opts.durationMs;
    if (opts.contextWindow !== undefined) this.window = opts.contextWindow;
  }

  sample(rssBytes: number, cpuSeconds: number): void {
    this.rss = rssBytes;
    this.peakRss = Math.max(this.peakRss ?? 0, rssBytes);
    this.cpu = cpuSeconds;
  }

  snapshot(): TurnMetrics {
    const sums = [...this.replies.values()].reduce(
      (a, u) => ({
        input: a.input + u.input,
        cacheRead: a.cacheRead + u.cacheRead + u.cacheWrite,
        output: a.output + u.output,
      }),
      { input: 0, cacheRead: 0, output: 0 },
    );
    const t = this.totals ?? sums;
    return {
      ...(this.model !== undefined && { model: this.model }),
      ...(this.context !== undefined && { contextTokens: this.context }),
      ...(this.window !== undefined && { contextWindow: this.window }),
      inputTokens: t.input,
      cachedTokens: t.cacheRead,
      outputTokens: t.output,
      ...(this.cost !== undefined && { costUsd: this.cost }),
      durationMs: this.duration ?? Date.now() - this.started,
      ...(this.peakRss !== undefined && { peakRssBytes: this.peakRss }),
      ...(this.rss !== undefined && { rssBytes: this.rss }),
      ...(this.cpu !== undefined && { cpuSeconds: this.cpu }),
    };
  }
}

/** Calls `fn` at most once per `ms`; `flush` sends what is still waiting. */
export function throttle(
  fn: () => void,
  ms: number,
): { call: () => void; flush: () => void } {
  let last = 0;
  let timer: NodeJS.Timeout | undefined;
  const run = () => {
    timer = undefined;
    last = Date.now();
    fn();
  };
  return {
    call: () => {
      if (timer) return;
      const wait = last + ms - Date.now();
      if (wait <= 0) run();
      else timer = setTimeout(run, wait);
    },
    flush: () => {
      if (timer) {
        clearTimeout(timer);
        run();
      }
    },
  };
}
