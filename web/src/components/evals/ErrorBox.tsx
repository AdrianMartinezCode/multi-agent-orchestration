import { Icon } from "../ui.tsx";

/** The failed-request box of the Evals views: the reason and Try again. */
export function ErrorBox({
  error,
  onRetry,
  what = "evals",
}: {
  error: string;
  onRetry: () => void;
  /** What did not load. */
  what?: string;
}) {
  return (
    <div className="mx-error" role="alert">
      <Icon.Alert size={16} aria-hidden="true" />
      <p>{`Couldn't load ${what}: ${error}.`}</p>
      <button type="button" className="btn secondary" onClick={onRetry}>
        Try again
      </button>
    </div>
  );
}

/** Three skeleton tiles while a view loads. */
export function Loading() {
  return (
    <div className="ev-skeletons" aria-busy="true">
      <p className="ev-visually-hidden">Loading evals…</p>
      <div className="ev-tiles">
        {[0, 1, 2].map((i) => (
          <div key={i} className="ev-skeleton tile" />
        ))}
      </div>
    </div>
  );
}
