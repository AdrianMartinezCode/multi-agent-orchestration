---
name: accessibility-audit
description: "WCAG 2.2 AA checks you can run with the browser tools (accessibility tree, keyboard path, focus, contrast, names and roles, target size, reflow), how to rate and report them, and which checks stay manual. Load it for an audit, a redesign baseline or a check of a built branch, after page-capture."
---
# Accessibility audit

Target: WCAG 2.2 level AA. Automated and scripted checks find only part of the barriers; a clean run is not conformance, and an accessibility finding from them is a lead to confirm in a screenshot. Run this pass yourself: `ux-inspector` has no browser, so give it only the accessibility tree text for names and order.

Do it after `page-capture`, on the same screens and states, in the same turn. The scripts are in `references/snippets.md`; run them with `browser_evaluate`.

## 1. Read the tree

`browser_snapshot` on each screen. Look for: controls with no name or only an icon, a name that differs from the visible label (2.5.3), the wrong role (a clickable `generic`, a tab that is a `button`), headings that skip a level or say nothing (2.4.6), missing `main` and `nav` landmarks, state not exposed (selected, expanded, busy), a dialog or drawer without a name. Then run snippet 1 for the same facts in bulk (language, page title, names, image alt, targets under 24 px, clickable things that cannot take focus, tab-order candidates).

## 2. Walk it with the keyboard

Per screen, press Tab from the top (`browser_press_key`) and run snippet 3 after each stop, for at most 30 stops; take a screenshot at any stop that fails, and at one that passes per screen.

- **Reach** (2.1.1): every control a mouse user uses is reached; Enter or Space activates it; arrow keys work inside tabs and lists the way their role promises.
- **Order** (2.4.3, 1.3.2): follows the visual and reading order. Snippet 1 lists candidates.
- **Visible** (2.4.7, 1.4.11): a focus ring on every stop, at least 3 : 1 against what is behind it, not clipped.
- **Not covered** (2.4.11): `coveredBy` empty; a sticky bar, drawer or toast never hides the focused control.
- **No trap, and dialogs** (2.1.2): open each drawer or dialog; Tab stays inside while it is open, Escape closes it, focus returns to the control that opened it. Leaving a text box needs no mouse.
- **Skip** (2.4.1): a skip link or landmarks that let a keyboard user pass the top bar.
- **No change on focus or input alone** (3.2.1, 3.2.2): moving focus or picking an option does not navigate or send.

## 3. Measure

- **Contrast** (1.4.3 text 4.5 : 1, large text 3 : 1; 1.4.11 UI parts and focus rings 3 : 1): snippet 2 in each state, in both colour schemes (`browser_emulate_media` `colorScheme`). Muted text, chips, placeholders, disabled-looking but active controls and text on tinted status backgrounds are where it fails.
- **Names and roles** (4.1.2, 1.1.1, 3.3.2): snippet 1 `noName` and `imgNoAlt`; every input has a visible label (a placeholder is not one).
- **Target size** (2.5.8): `small` from snippet 1, minus the exceptions named there.
- **Not by colour alone** (1.4.1): status, selection and error are also told by text, icon or shape. Judge from the screenshot.
- **Reflow and zoom** (1.4.10, 1.4.4): `browser_resize` to 320 wide and check `document.documentElement.scrollWidth > innerWidth` (a data table may scroll inside its own box); at 720 × 450 on a 1440 × 900 layout, which is the same width as 200 % zoom, nothing is lost or overlaps.
- **Text spacing** (1.4.12): inject `*{line-height:1.5!important;letter-spacing:.12em!important;word-spacing:.16em!important}` with `browser_evaluate`, take a screenshot, and look for clipped or overlapping text.
- **Motion** (2.2.2; the reduced-motion preference is best practice, not AA): `browser_emulate_media` `reducedMotion` `reduce`; does what moves on its own stop, or can the user stop it?
- **Forms and errors** (3.3.1, 3.3.3, 4.1.3): trigger an error or a failure state if the page can; it is told in words next to the thing, and a status change reaches a live region (`role=status` or `alert` in the tree).
- **Drag** (2.5.7): if something is dragged, there is a click alternative.

## 4. Cannot be checked here: mark as manual

Say these in **Not checked** as manual-only, with the reason, instead of passing them: what a screen reader announces and in what order (VoiceOver, NVDA, TalkBack); whether names, alt text and link text are meaningful in context (2.4.4, 1.1.1, only partly judged from the tree); high-contrast and forced-colours rendering beyond `forcedColors` emulation; plain-language and error-message quality (3.3.3); consistent help and navigation across pages (3.2.3, 3.2.6); redundant entry and authentication (3.3.7, 3.3.8); real touch, voice and switch use; Lighthouse and axe scores (not available to you).

## Rating

Same scale as `heuristic-evaluation`: S4 a keyboard or assistive-technology user cannot finish a task (a trap, a needed control unreachable or without a name); S3 a Level A failure on a frequent flow, or text under 3 : 1, or no focus ring; S2 an AA failure on a secondary element (text 3 : 1 to 4.5 : 1, a 20 px target, a skipped heading level); S1 cosmetic, or best practice beyond AA. Count a failure once and list where it repeats.

## Finding line

`S<n>` | screen and element (screenshot, and the measured value: ratio, size, the `coveredBy` element) | what the user experiences, for whom (keyboard, screen-reader, low-vision, touch user) | `WCAG <number> <name> (<level>)` | direction in one line. Mark how you know: `measured`, `seen` or `read from tree`. Every finding has a screenshot; a name or order problem that only the tree shows cites the snapshot text and a screenshot of the control.

Adapted from addyosmani/web-quality-skills skills/accessibility (MIT).
