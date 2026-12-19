---
name: land
description: Question 3, land the branch at the gate and register the plugin
agent: onboarding-lead
gate: human
next: [evaluate]
order: 7
---
Call `land_plugin` with the checkout's branch; the gate asks the human, and that approval is question 3. It says it also registers the plugin. Then run `validate_plugin` on the checkout.

Call `register_plugin` for the checkout; after your approved land the gate allows it without a second ask. Then `list_plugins`, and check the new agents are there. A refused command is never an `ask_human`: see `protocols/refusals.md`.
