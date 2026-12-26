import {
  createContext,
  useContext,
  useState,
  useSyncExternalStore,
} from "react";

/**
 * Unsent text by conversation, in memory only: it outlives the box it was typed
 * in, and a send that finishes after that box is gone still clears it.
 */
export function draftStore() {
  const texts = new Map<string, string>();
  const inFlight = new Set<string>();
  const listeners = new Set<() => void>();
  const changed = () => {
    for (const listener of listeners) listener();
  };
  return {
    text: (key: string) => texts.get(key) ?? "",
    write: (key: string, text: string) => {
      if (text) texts.set(key, text);
      else texts.delete(key);
      changed();
    },
    sending: (key: string) => inFlight.has(key),
    setSending: (key: string, on: boolean) => {
      if (on) inFlight.add(key);
      else inFlight.delete(key);
      changed();
    },
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

export const DraftsContext = createContext<ReturnType<
  typeof draftStore
> | null>(null);

/** The draft under `key`. With no key or no provider it lasts as long as the component. */
export function useDraft(key?: string) {
  const shared = useContext(DraftsContext);
  const [own] = useState(draftStore);
  const store = shared && key !== undefined ? shared : own;
  const k = key ?? "";
  const text = useSyncExternalStore(store.subscribe, () => store.text(k));
  const sending = useSyncExternalStore(store.subscribe, () => store.sending(k));
  const setText = (next: string) => store.write(k, next);
  return { key: k, text, setText, sending, store };
}
