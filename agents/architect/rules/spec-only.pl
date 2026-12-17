% The architect writes only its spec, under runs/ in its worktree, and asks
% only the scout and the researcher (ADR 0086).
uses(edit_only(spec_only, ['/runs'])).
uses(delegate_only(asks_scout_or_researcher, [scout, researcher])).
