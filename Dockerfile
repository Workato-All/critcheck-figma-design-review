# CritCheck backend — the whole repo ships in the image because the review
# runs the repo's own .claude/skills + compiled MCP server (dist/) at runtime.
FROM node:22-slim

# Outbound TLS to the Anthropic + Figma APIs. The version is pinned so the image
# is reproducible; bump it when Debian bookworm ships a new ca-certificates.
RUN apt-get update \
  && apt-get install -y --no-install-recommends ca-certificates=20230311+deb12u1 \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# MCP server: install + compile.
COPY package.json package-lock.json tsconfig.json ./
RUN npm ci
COPY src ./src
RUN npm run build

# The skills the Agent SDK loads at review time.
COPY .claude ./.claude
COPY team-profile ./team-profile

# Backend service. Dependencies first so a code change doesn't reinstall them.
COPY backend/package.json backend/package-lock.json ./backend/
WORKDIR /app/backend
RUN npm ci --omit=dev
WORKDIR /app
# The whole directory, not a hand-listed set: the previous explicit list had
# drifted and was missing four modules server.mjs imports, so the image failed
# at startup. Tests and the live smoke scripts are held out by .dockerignore.
COPY backend/ ./backend/

# Keep OAuth tokens outside the app tree in a directory the runtime user can
# write. Mount persistent storage here so reconnects survive container restarts.
RUN mkdir -p /var/lib/design-check && chown node:node /var/lib/design-check

# Drop root for the running service. The app tree stays root-owned and
# unwritable. HOME is set explicitly for the Agent SDK.
ENV HOME=/home/node
ENV FIGMA_OAUTH_TOKEN_PATH=/var/lib/design-check/figma-oauth-tokens.json
USER node

# Secrets (ANTHROPIC_API_KEY, FIGMA_OAUTH_CLIENT_ID,
# FIGMA_OAUTH_CLIENT_SECRET, FIGMA_OAUTH_REDIRECT_URI, AUTH_TOKEN) come from the host's
# env config — never bake them into the image.
# The container must listen beyond loopback, so the backend requires AUTH_TOKEN.
ENV HOST=0.0.0.0
ENV PORT=8787
EXPOSE 8787

# Liveness for the orchestrator. /health sits behind the same shared-secret gate
# as everything else, so the probe sends AUTH_TOKEN when one is configured.
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "const t=process.env.AUTH_TOKEN;fetch('http://127.0.0.1:'+(process.env.PORT||8787)+'/health',{headers:t?{'x-auth-token':t}:{}}).then(r=>{process.exit(r.ok?0:1)}).catch(()=>{process.exit(1)})"

CMD ["node", "backend/server.mjs"]
