import { useCallback, useEffect, useState } from "react";
import { formatRoute, parseRoute, type Route } from "../route.ts";

const here = (): Route =>
  parseRoute(window.location.pathname, window.location.search);

/** The page's address as state: `navigate` pushes history, Back and Forward come back here (ADR 0112). */
export function useRoute(): [
  Route,
  (route: Route, opts?: { replace?: boolean }) => void,
] {
  const [route, setRoute] = useState<Route>(here);
  useEffect(() => {
    const onPop = () => setRoute(here());
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);
  const navigate = useCallback((next: Route, opts?: { replace?: boolean }) => {
    const url = formatRoute(next);
    if (url !== window.location.pathname + window.location.search) {
      window.history[opts?.replace ? "replaceState" : "pushState"](
        null,
        "",
        url,
      );
    }
    setRoute(next);
  }, []);
  return [route, navigate];
}
