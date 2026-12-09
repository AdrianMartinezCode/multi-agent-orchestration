import { createContext, useContext, useEffect, useRef, useState } from "react";

/**
 * The shared refresh signal: App bumps it when messages arrive or turns finish
 * (useWorld), and every data hook below fetches again. Without a provider it
 * stays 0 and nothing refetches.
 */
export const RefreshContext = createContext(0);

export type Fetched<T> = { data: T | null; error: string };

/**
 * Fetches `load()` when `key` changes or the refresh signal bumps. Data stays
 * on screen while the next fetch runs; a failure sets `error` (and calls
 * `onError` if given). A null `load` fetches nothing and gives null data.
 */
export function useFetched<T>(
  load: (() => Promise<T>) | null,
  key: string,
  onError?: (e: unknown) => void,
): Fetched<T> {
  const signal = useContext(RefreshContext);
  const latest = useRef({ load, onError });
  latest.current = { load, onError };
  const [state, setState] = useState<Fetched<T>>({ data: null, error: "" });
  // biome-ignore lint/correctness/useExhaustiveDependencies: key and the signal are the refetch triggers
  useEffect(() => {
    const run = latest.current.load;
    if (!run) return setState({ data: null, error: "" });
    let alive = true;
    run().then(
      (data) => alive && setState({ data, error: "" }),
      (e) => {
        if (!alive) return;
        setState((s) => ({
          data: s.data,
          error: e instanceof Error ? e.message : String(e),
        }));
        latest.current.onError?.(e);
      },
    );
    return () => {
      alive = false;
    };
  }, [key, signal]);
  return state;
}
