% The onboarding lead writes only under .agentbus/ and routes the steps: its two
% members and the core scout, researcher and builder (the builder only for a
% plugin agent that needs an agent.ts). A task for an agent of a plugin it did
% not register in this task asks the human, and one for an agent of the plugin
% it registered is allowed, the human's "evaluate now" covering it.
% Its commits run the repo's hooks. See ADR 0160, 0161, 0165, 0190.
uses(edit_only(onboard_only, ['/.agentbus'])).
uses(no_verify_skip).
uses(delegate_only_or_ask(onboarding_delegates, [advocate, 'onboard-researcher', scout, researcher, builder])).
