---
name: spec-coverage
description: "How to check that a feature's spec, or a design's acceptance checks, is surfaced on the page: requirements, paths, states, verdicts. Load it for coverage tasks and for checking a built branch."
---
# Spec coverage

Method after OneRedOak `design-review` (MIT: interaction, responsive, polish, accessibility, robustness, content phases) and the Playwright test agents' planner (Apache-2.0: from a spec to a list of reachable flows).

## 1. Requirements

From the spec, the ADR, the guide or the design's acceptance checks, list what a user should be able to **see or do** on the page. One line each, numbered. Skip what has no user-visible part (storage, gate internals), but note anything the user needs to know about (a limit, a state, a reason). For this repo, a feature is "on the page" when it is visible where the user would look for it, not only in the Database tab or raw JSON.

## 2. Paths

For each requirement, the shortest path from the page's start to it, as browser steps. Group requirements that share a path into one walk.

## 3. States

For each requirement, the states that matter: present and absent (an agent with and without a team or a soul), empty, many, long text, error, running. The demo sandbox seeds most; say which you could not reach.

## 4. Check each

- **Shown**: visible on the expected screen, labelled in the user's words, consistent with how the same thing appears elsewhere.
- **Hard to find**: reachable but hidden (only in a details panel, only on hover, only in one view of several, unlabelled).
- **Missing**: not on the page, or only as raw data.

Also for each shown requirement: does it hold at a narrow viewport, does it keep keyboard focus and a readable contrast, does long or missing data break the layout, does the console stay clean?

## 5. Output

A table: # | requirement | verdict | path (steps) | screenshot | note. Then findings for every `hard to find` and `missing` (severity by how much the user needs it), and any polish or robustness problem found on the way.

For a `check` of a built branch, the requirements are the design's acceptance checks plus the original findings it meant to fix: each `fixed`, `partly fixed` or `not fixed`. A blocking finding is a severity 3 or 4, or an acceptance check that fails.
