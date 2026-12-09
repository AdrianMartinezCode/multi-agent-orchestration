import { createContext } from "react";
import { formatRoute, type Route } from "../route.ts";

/**
 * How a link inside the page goes to another page. App provides `navigate`;
 * without a provider a plain load of the address does the same.
 */
export const OpenRouteContext = createContext<(r: Route) => void>((r) => {
  window.location.assign(formatRoute(r));
});
