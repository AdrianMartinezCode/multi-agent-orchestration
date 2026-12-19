---
name: UI quality
eval_profile: team
description: "Evaluates and improves a web UI: audits a page against product docs, checks a feature is surfaced, acts on user feedback, or redesigns a view, with your approval before anything is built. Use to hand off any UI or UX quality work."
lead: ui-lead
members: [ux-evaluator, ui-designer]
---
The lead does not read code or look at pages. It hands each step to one agent with `create_task`, passes the `Workspace:` path as `workspace`, and gives the agent the full input (docs, spec, feedback, the page URL, earlier findings): agents have not seen the conversation.

- `ux-evaluator` looks at the page and returns validated findings with screenshots: audits, spec coverage, reproducing feedback, and checking a built branch.
- `ui-designer` turns findings or a request into a design (`DESIGN.md` and a mockup it screenshots). It does not write production code.
- `builder` (dev team) builds an approved design, tests first, as a cross-team task.

The agents' browsers open only pages already running on this machine; the caller starts them (`pnpm sandbox:ui <port>` for this repo) and the lead asks for the URL. Nothing is built before the caller approves the design. After a build, the evaluator checks the branch; the builder gets one fix round. A step that fails is retried once with the error added; if it fails again, the lead stops and reports.
