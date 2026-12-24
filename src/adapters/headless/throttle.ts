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
