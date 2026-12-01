# E1. Messages: markdown and input

Status: planned
Depends on: E0
Read first: [README decision 2](README.md), architecture [§ Messaging](../../architecture.md#messaging) (bodies are markdown)

## Goal

Message bodies read as formatted markdown, safely, and the input sends on Enter.

## Scope

- `Markdown` component: `react-markdown` with `remark-gfm`, raw HTML off, `rehype-sanitize`; links open in a new tab with `rel="noreferrer noopener"`; images are not loaded (shown as their alt text and URL), since `img-src` stays `'self'`. Code blocks in monospace, no highlighting library.
- Used for message bodies and final answers in the transcript (and later in E3).
- `Composer` component: a textarea; Enter sends, Shift+Enter inserts a newline, Enter during IME composition (`isComposing`) does nothing; empty or whitespace-only text is not sent; the box grows up to a few lines.

## Acceptance

- [ ] Component test: headings, lists, tables, code and links render as elements; `<script>` and `<img onerror>` in a body show as text; a `javascript:` link is not a link.
- [ ] Component test: Enter calls send once and clears; Shift+Enter adds a newline; Enter while composing does not send.

## ADRs to write

- Markdown rendered as React elements, raw HTML off, sanitised (README decision 2).
