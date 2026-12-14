---
name: design-tokens
description: "How to decide which design tokens (colour, type, spacing, radius, shadow, motion) a design uses, reuse the page's existing ones first, add new ones with light and dark values, and write the Tokens section of DESIGN.md. Load it when a design adds or changes any colour, size, spacing or motion."
---
# Design tokens in a design

Every value the design shows comes from a token, and the page already has most of them. Your job is to name them, reuse them, and justify each new one. You write no token file: the builder adds new tokens to the page's own file.

## 1. Inventory what exists

Read the page's token file first (this repo: `web/src/styles/tokens.css`; any repo: `:root` custom properties, a `theme` or `tokens` file, a Tailwind config, a theme provider) and the components that use it. Write down, in your notes, the names by group: colour roles (surface, text, border, accent, status, each with its soft variant), type sizes and weights, spacing steps, radii, shadows, motion durations, and how dark mode is switched (here: the `prefers-color-scheme` media query overriding the same names). Extend this system; never replace it or add a second naming scheme.

## 2. Reuse before you add

Map every colour, size and space in the design to an existing token. Only when nothing fits, and the nearest existing token would be wrong for a stated reason (not "slightly nicer"), add one. Rules for a new token:

- **Named by role, not value**, in the page's pattern (here short names like `--accent-soft`, `--s-3`, `--t-md`, `--r-card`): `--warn-soft`, not `--amber-100`.
- **One value per role**: if two tokens would differ by a few percent, keep one.
- **Both colour schemes**: a new colour gets a light and a dark value, chosen for the dark scheme and not inverted: slightly softer text on the background, accents lighter, shadows heavier, soft tints darker. Check each text pair at 4.5 : 1 and each UI part (border, focus ring, icon) at 3 : 1, in both schemes.
- **On the existing scales**: spacing on the page's grid, type no smaller than its minimum, radii from the set. A one-off value is a missing step: add the step or use the nearest.
- **Motion**: durations under about 200 ms for small changes; say if the new motion needs a `prefers-reduced-motion` fallback.
- **No raw values in components**: the mockup and the changes use token names only.

## 3. Greenfield only

If the target has no tokens at all (another repo, a first page), propose the smallest set that covers the design, as CSS custom properties: colour roles (background, surface, text, muted text, border, accent, accent text, focus, success, warning, error, info, each with a soft tint), spacing steps from one base unit (4 px), a type scale with weights and line heights, three or four radii, two or three shadows, motion durations. Light and dark both. Say it is a proposal for the builder to create, and keep it to what the design uses.

## 4. In the mockup

Copy the page's `:root` token names into the mockup's inline CSS and use only `var(--name)`, so the builder maps it one to one. Define a new token in the same block, marked `/* new */`. Capture the mockup in the other colour scheme too when it adds or changes a colour (`browser_emulate_media` `colorScheme`).

## 5. The Tokens section of DESIGN.md

- **Reused**: one line of the token names the design relies on.
- **New or changed**: a table, one row per token: name | light | dark | used for | why no existing token fits. Say which file the builder adds it to.
- **Contrast checks**: the pairs you computed, with ratios, in both schemes.
- If nothing is new: "No new tokens."

Adapted from julianoczkowski/designer-skills design-tokens (Apache-2.0, LICENSE in this folder); modified: reuse-first inventory, the repo's own token names and file, DESIGN.md output instead of a generated token file, and the brief-file, philosophy and Tailwind or theme-provider steps dropped.
