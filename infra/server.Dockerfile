# Today's server in a container (E2). Build it from the repo root through
# compose.server.yaml; server.Dockerfile.dockerignore says what goes in.
# No token or key belongs in this file or in any layer.
FROM node:24.24.0-trixie-slim

# The ids of the user the server runs as.
ARG APP_UID=1000
ARG APP_GID=1000
# The same as "packageManager" in package.json.
ARG PNPM_VERSION=12.25.1
# The same as "claudeCodeVersion" of the Agent SDK in the lockfile.
ARG CLAUDE_CODE_VERSION=2.1.357

# procps has `ps`, which samples the memory and CPU of each CLI turn.
RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates git procps \
 && rm -rf /var/lib/apt/lists/*
RUN npm install -g "pnpm@${PNPM_VERSION}" "@anthropic-ai/claude-code@${CLAUDE_CODE_VERSION}" \
 && claude --version \
 && npm cache clean --force

# The base image has a user `node`: give it the ids asked for (-o accepts an id
# already in use). The two folders under it and /app/data become volumes.
RUN groupmod -o -g "${APP_GID}" node \
 && usermod -o -u "${APP_UID}" -g "${APP_GID}" node \
 && install -d -o node -g node /app /app/data /home/node/.claude

WORKDIR /app
USER node

# Dependencies first, so a change of code does not install them again.
# better-sqlite3 brings its binaries, so no compiler is needed; the second
# command fails the build if that stops being true.
COPY --chown=node:node package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile \
 && node -e "require('better-sqlite3')(':memory:').close()" \
 && rm -rf /home/node/.cache

COPY --chown=node:node . .
RUN pnpm build:web

# Agents with `workspace: .` work in git worktrees of /app, so it must be a
# repository. It has one commit and no remote: the server cannot pull an update
# of itself (agentbus/agents/ops, apply_update).
RUN git init -q -b main \
 && git config user.name "maorch container" \
 && git config user.email "maorch@localhost" \
 && git add -A \
 && git commit -q -m "The files of this image"

# Claude Code must not update the pinned version.
ENV DISABLE_AUTOUPDATER=1

ENTRYPOINT ["node", "--import", "tsx", "src/cli.ts"]
CMD ["serve", "--port", "7877"]
