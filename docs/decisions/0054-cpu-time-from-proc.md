# 0054. CPU time from /proc on Linux

- Status: accepted
- Date: 2026-12-02
- Amends: [0053](0053-turn-metrics.md) (process numbers by sampling)

## Context

ADR 0053 reads memory and CPU time of the `claude` process with `ps -o rss=,time=`. On a real turn the CPU column read `0`: `ps` prints CPU time as `[dd-]hh:mm:ss`, whole seconds, and a `claude` process uses about a second of CPU in a ten-second turn.

## Decision

- On Linux, CPU time is utime + stime from `/proc/<pid>/stat`, divided by 100 clock ticks per second (the value on every common Linux).
- `ps` still gives the memory, and the CPU time when `/proc` is not there (macOS).

## Consequences

- Short turns show real CPU time (a ten-second real turn read 0.68 s rising to 1.19 s).
- If a Linux system used another clock tick rate, the CPU time would be scaled wrong; none of ours does.
