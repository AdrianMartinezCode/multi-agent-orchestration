% Channels (ADR 0228).
% channel(Op, [OwnerTask, OwnerAgent, Taint]): the tool on the channel of one
% piece of work. Op is post, reply, read or thread; Taint says whether the call
% asks for the text of a tainted message. Every op is allowed; no_channel and
% no_channel_posts (rules/lib) take it away.
feature_rule(channels, _, channel(_, _), allow, 'channel/2') :- !.
