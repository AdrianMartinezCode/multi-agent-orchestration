/** First tab stop: jumps to the page's main region. */
export function SkipLink() {
  return (
    <button
      type="button"
      className="skip"
      onClick={() => {
        const main = document.querySelector("main");
        main?.setAttribute("tabindex", "-1");
        main?.focus();
      }}
    >
      Skip to content
    </button>
  );
}
