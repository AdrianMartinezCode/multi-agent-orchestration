# 0042. Markdown is rendered as React elements, raw HTML as text, sanitised

- Status: accepted
- Date: 2026-12-01

## Context

Message bodies and agents' answers are markdown (architecture § Messaging). They come from models and from outside events, so they are untrusted. The page must show them formatted ([iteration 6](../plan/iteration-6/README.md), decision 2) without ever building HTML from strings (ADR 0041), and under a CSP that loads nothing from other origins.

## Decision

- **Renderer:** `react-markdown` with `remark-gfm` (tables, task lists, strikethrough, autolinks), plus `rehype-sanitize` with its default (GitHub) schema. The markdown becomes React elements; nothing is set as HTML.
- **Raw HTML shows as literal text.** A small remark step turns raw HTML nodes into text, so an agent writing `<b>x</b>` or `<script>` is seen as such, not hidden or rendered.
- **Links:** react-markdown's default URL transform drops unsafe schemes (`javascript:`, `data:` and so on). A link left without a URL is shown as plain text. Other links open in a new tab with `rel="noreferrer noopener"`.
- **Images are not loaded.** They show as `[image: <alt> <url>]`. Loading them would let agent output make the browser fetch from other hosts (the CSP's `img-src 'self'` blocks it anyway), and nothing in the page needs pictures yet.
- **No syntax highlighting:** code blocks are plain monospace.
- **Input:** the `Composer` textarea sends on Enter, adds a line on Shift+Enter, and does nothing on Enter while an input method is composing (`isComposing`). Blank text is not sent, and a failed send keeps the text.

## Consequences

- The bundle grows by about 170 KB (unminified dependencies included). That is fine for a local page.
- An agent cannot style the page or run code through its output. The worst it can do is format text.
- If pictures are wanted later, they need a decision on which sources to trust and a CSP change.
