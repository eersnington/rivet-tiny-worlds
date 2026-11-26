# The runner image for Rivet Cloud. One node runs everything: the World
# actors, the HTTP API and the web app.
# Build with: docker build --platform linux/amd64 -t tiny-worlds:local .
FROM node:22-bookworm-slim AS base
WORKDIR /app
RUN corepack enable
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml rivetkit-effect-3.1.2-rc.7.tgz ./

# Builds the Effect UI frontend to web/dist. `@effect/ui` installs from a
# pkg.pr.new snapshot, so this install needs network access.
FROM base AS web
RUN pnpm install --frozen-lockfile
COPY tsconfig.json ./
COPY shared shared
COPY web web
RUN pnpm build

FROM base
# A runner never starts an engine or Rivet Services, so drop their binaries.
RUN pnpm install --prod --frozen-lockfile \
	&& rm -rf node_modules/.pnpm/@rivetkit+engine-cli-* node_modules/.pnpm/@rivet-dev+services-* \
		node_modules/.pnpm/@rivet-dev+agentos-* node_modules/.pnpm/@rivet-dev+agent-os-* node_modules/.pnpm/@agentos-software* \
	&& rm -rf /root/.local/share/pnpm /root/.cache
COPY shared shared
COPY server server
COPY --from=web /app/web/dist web/dist
ENV NODE_ENV=production
# The cluster sets PORT (8080) and RIVETKIT_METRICS_PORT (9464). A small node
# has 1 to 2 GiB of RAM, so cap the JavaScript heap well under it.
ENV NODE_OPTIONS=--max-old-space-size=256
# Node runs the TypeScript sources directly (type stripping).
CMD ["node", "server/main.ts"]
