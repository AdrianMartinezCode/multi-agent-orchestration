import { execFile } from "node:child_process";

// Memory and CPU of a running `claude` process (ADR 0053), read with `ps`,
// which works on Linux and macOS. Its own children (Bash commands) are not counted.

/** `[[dd-]hh:]mm:ss` (ps `time`) → seconds. */
export function parseCpuTime(s: string): number {
  const [days, rest] = s.includes("-") ? s.split("-") : ["0", s];
  const parts = (rest ?? "").split(":").map(Number);
  while (parts.length < 3) parts.unshift(0);
  const [h, m, sec] = parts as [number, number, number];
  return Number(days) * 86400 + h * 3600 + m * 60 + sec;
}

/** One reading: resident memory in bytes and CPU seconds, or null if the process is gone. */
export function readProcess(
  pid: number,
): Promise<{ rssBytes: number; cpuSeconds: number } | null> {
  return new Promise((done) => {
    execFile("ps", ["-o", "rss=,time=", "-p", String(pid)], (err, out) => {
      const [rss, time] = out.trim().split(/\s+/);
      if (err || !rss || !time || !Number.isFinite(Number(rss))) {
        return done(null);
      }
      done({ rssBytes: Number(rss) * 1024, cpuSeconds: parseCpuTime(time) });
    });
  });
}

/** Reads `pid` every `ms` until stopped; a reading after stop is dropped. */
export function sampleProcess(
  pid: number,
  ms: number,
  onSample: (s: { rssBytes: number; cpuSeconds: number }) => void,
): () => void {
  let stopped = false;
  const tick = async () => {
    const s = await readProcess(pid);
    if (s && !stopped) onSample(s);
  };
  void tick();
  const timer = setInterval(() => void tick(), ms);
  return () => {
    stopped = true;
    clearInterval(timer);
  };
}
