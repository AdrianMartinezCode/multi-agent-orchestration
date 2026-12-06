#!/usr/bin/env sh
# Prints one line per milestone of this session's tasks (ADR 0070): started,
# subagents, input-required, completed, failed. Claude Code turns each line
# into a notification. Needs AGENTBUS_TOKEN (from `pnpm cli external add`);
# without it there is nothing to watch, so it exits quietly.
[ -n "$AGENTBUS_TOKEN" ] || exit 0
url="${AGENTBUS_URL:-http://127.0.0.1:7777}/external/stream"
while :; do
  curl -sSN --fail -H "Authorization: Bearer $AGENTBUS_TOKEN" "$url" 2>/dev/null
  # 401 means the token was removed: stop rather than retry forever.
  code=$(curl -s -o /dev/null -w '%{http_code}' --max-time 2 \
    -H "Authorization: Bearer $AGENTBUS_TOKEN" "$url")
  [ "$code" = "401" ] && { echo "agentbus: token refused; monitor stopped"; exit 0; }
  sleep 10
done
