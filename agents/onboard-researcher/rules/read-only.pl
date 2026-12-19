% The onboard researcher reads the repo; it edits nothing and hands work only to
% the scout and the researcher, to map code or find stack knowledge (ADR 0163).
uses(no_edit(onboard_read_only)).
uses(delegate_only(onboard_researcher_delegates, [scout, researcher])).
