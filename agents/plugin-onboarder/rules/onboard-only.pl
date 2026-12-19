% The plugin onboarder writes only under .agentbus/ and hands tasks to scouts
% and the researcher; a task for an agent of a plugin it did not register in
% this task asks the human, and one for an agent of the plugin it registered is
% allowed, the human's "evaluate now" covering it (ADR 0160, 0161).
uses(edit_only(onboard_only, ['/.agentbus'])).
uses(delegate_only_or_ask(onboarder_delegates, [scout, researcher])).
