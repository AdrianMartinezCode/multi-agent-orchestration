import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";

// Memory and CPU of a running `claude` process (ADR 0053), read with `ps`,
// which works on Linux and macOS. `ps` shows CPU time in whole seconds, so on
// Linux it comes from /proc instead. Its own children (Bash commands) are not counted.

/** `[[dd-]hh:]mm:ss` (ps `time`) → seconds. */
export function parseCpuTime(s: string): number {
  const [days, rest] = s.includes("-") ? s.split("-") : ["0", s];
  const parts = (rest ?? "").split(":").map(Number);
  while (parts.length < 3) parts.unshift(0);
  const [h, m, sec] = parts as [number, number, number];
  return Number(days) * 86400 + h * 3600 + m * 60 + sec;
}

/** Clock ticks per second for /proc times; 100 on every common Linux. */
const CLK_TCK = 100;

/** utime + stime from a /proc/<pid>/stat line, in seconds. */
export function procCpuSeconds(stat: string): number | undefined {
  // Fields after the command name, which is in parentheses and may hold spaces.
  const rest = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
  const utime = Number(rest[11]);
  const stime = Number(rest[12]);
  if (!Number.isFinite(utime) || !Number.isFinite(stime)) return undefined;
  return (utime + stime) / CLK_TCK;
}

/** One reading: resident memory in bytes and CPU seconds, or null if the process is gone. */
export async function readProcess(
  pid: number,
): Promise<{ rssBytes: number; cpuSeconds: number } | null> {
  const s = await readPs(pid);
  if (!s) return null;
  const stat = await readFile(`/proc/${pid}/stat`, "utf8").catch(() => "");
  const cpu = stat ? procCpuSeconds(stat) : undefined;
  return cpu === undefined ? s : { ...s, cpuSeconds: cpu };
}

function readPs(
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
