---
name: research
description: The onboard researcher profiles the repo's recurring tasks with evidence
agent: onboard-researcher
next: [advocate]
order: 2
---
Task `onboard-researcher` once, with the target as `workspace`, the scouts' maps and the core roster. Ask for the repo's recurring tasks with evidence (git log, CI files, Makefile, scripts), the operations of the product (from its README, docs, MCP tool list and API routes) with the product's own MCP or API tool for each, the declared commands, and for each task and operation the core agent that already covers it or "none". It starts its own readers; send no other task before the proposal.

Its result has two tables, "Recurring tasks" and "Operations of the product", which the advocate and the proposal both use. Every command in it is declared and unverified.
