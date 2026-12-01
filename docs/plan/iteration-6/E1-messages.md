# E1. Messages: markdown and input

Status: done
Depends on: E0
Read first: [README decision 2](README.md), architecture [§ Messaging](../../architecture.md#messaging) (bodies are markdown)

## Goal

Message bodies read as formatted markdown, safely, and the input sends on Enter.

## Scope

- `Markdown` component: `react-markdown` with `remark-gfm`, raw HTML off, `rehype-sanitize`; links open in a new tab with `rel="noreferrer noopener"`; images are not loaded (shown as their alt text and URL), since `img-src` stays `'self'`. Code blocks in monospace, no highlighting library.
- Used for message bodies and final answers in the transcript (and later in E3).
- `Composer` component: a textarea; Enter sends, Shift+Enter inserts a newline, Enter during IME composition (`isComposing`) does nothing; empty or whitespace-only text is not sent; the box grows up to a few lines.

## Acceptance

- [x] Component test: headings, lists, tables, code and links render as elements; `<script>` and `<img onerror>` in a body show as text; a `javascript:` link is not a link.
- [x] Component test: Enter calls send once and clears; Shift+Enter adds a newline; Enter while composing does not send.

## ADRs to write

- [0042](../../decisions/0042-markdown-rendering.md): markdown rendered as React elements, raw HTML off, sanitised (README decision 2).

## As built

- **`web/src/components/Markdown.tsx`:** `react-markdown` with `remark-gfm` and `remarkHtmlAsText`, a local step that turns raw HTML nodes into text, then `rehype-sanitize`. Its own components handle `a` (a new tab with `noreferrer noopener`, or plain text when the URL transform dropped the URL) and `img` (shown as `[image: alt url]`).
  - Used for every transcript row body: messages, answers, memory notes.
  - The plan said "raw HTML off". As built, raw HTML is shown as literal text instead of being dropped, so the human sees what the agent wrote.
- **`web/src/components/Composer.tsx`:**
  - Enter sends, Shift+Enter adds a line, and Enter during IME composition does nothing.
  - Blank text is not sent. The text clears on success and stays after a failure.
  - The box auto-grows to 160 px.
  - `PostForm` uses it, replacing the Ctrl/Cmd+Enter textarea and the submit button.
- **CSS:** markdown styles (headings, code, tables, quotes) under `.markdown`. `.row .body` no longer uses `pre-wrap`.
- **Tests:**
  - `web/test/markdown.test.tsx`: elements for GFM; `<script>`, `<img onerror>` and `<b>` come out as text with no elements or handlers; `javascript:` and `data:` links are not links; images are not loaded.
  - `web/test/composer.test.tsx`: Enter sends once and clears; Shift+Enter is not prevented and does not send; composing does not send; blank text is not sent; a failure keeps the text.
- **Bundle:** `dist/web` JavaScript grew from 229 KB to 400 KB. It contains no `eval` or `new Function` (checked), so the strict CSP holds.
