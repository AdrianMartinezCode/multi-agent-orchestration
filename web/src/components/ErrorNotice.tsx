/** What failed, wherever the human is: announced, and theirs to dismiss. */
export function ErrorNotice({
  error,
  onDismiss,
  inline = false,
}: {
  error: string;
  onDismiss: () => void;
  /** Inside a drawer, which covers the page's own notice. */
  inline?: boolean;
}) {
  if (!error) return null;
  return (
    <div className={`error-notice${inline ? " inline" : ""}`} role="alert">
      <span>{error}</span>
      <button type="button" className="btn ghost sm" onClick={onDismiss}>
        Dismiss
      </button>
    </div>
  );
}
