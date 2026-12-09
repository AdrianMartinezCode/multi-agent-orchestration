---
name: interface-guidelines
description: "A condensed checklist of web interface rules (interaction, forms, content, layout, motion, accessibility, performance) to check a design against before handing it off."
---
# Interface guidelines

Condensed and reworded from Vercel's Web Interface Guidelines (vercel-labs/web-interface-guidelines, MIT) and WCAG 2.2 AA. Check your design against each section; put every rule it touches into its acceptance checks.

## Interaction

- Every action has a visible control; hover-only controls also appear on focus.
- Keyboard: everything reachable with Tab in visual order, visible focus ring, Escape closes overlays, Enter submits single-line input (here: Enter sends, Shift+Enter adds a line).
- Feedback within 100 ms: pressed, busy, done or failed. Long work shows progress or a running state.
- Destructive actions are separated from safe ones and say what they affect ("Stop this thread's turns").
- Targets at least 24×24 px; generous hit areas on rows and chips.
- Deep state lives in the URL where it helps (selected view, thread, agent) so links and Back work.

## Forms and input

- Labels always visible (no placeholder-only labels); errors next to the field, in words that say how to fix it.
- Don't block typing or paste; keep input after an error.
- Pickers with many options group and search them; show what is selected.

## Content

- Words the user uses; ids only next to a readable name.
- Empty states say what goes here and how to get it.
- Long text truncates with a full view on demand; numbers align and use tabular figures; dates relative with the exact time on hover.
- Status by icon or text plus colour, never colour alone.

## Layout

- One focal point per view; consistent spacing scale; align to a grid.
- Works from 390 px to wide screens; nothing overflows horizontally; sticky headers don't hide content.
- Scroll regions are obvious and keep their position on update; new messages don't yank the reader who scrolled up.

## Motion

- Only to explain a change; under 200 ms for small changes; respect `prefers-reduced-motion`.

## Accessibility

- Text contrast 4.5:1 (3:1 for large text and UI parts); both colour schemes if the page has two.
- Semantic elements (button, nav, main, list), names for icon buttons, live regions for streaming or status updates.

## Performance

- No layout shift when data arrives (reserve space, skeletons); long lists virtualised or paged.
