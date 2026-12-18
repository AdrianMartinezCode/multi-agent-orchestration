% The plugin onboarder writes only under .agentbus/ and hands tasks to scouts
% and the researcher; a task for a plugin agent (an id with a dot) asks the
% human, one approval per task (ADR 0160).
uses(edit_only(onboard_only, ['/.agentbus'])).
uses(delegate_only_or_ask(onboarder_delegates, [scout, researcher])).
