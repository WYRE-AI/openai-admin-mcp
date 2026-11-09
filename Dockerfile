# node:22-alpine, pinned by manifest-list digest. Bump deliberately.
FROM node:22-alpine@sha256:0e1754758c2df4cfa3e68d59e2e1b7374bb7fd9ea6328eaaacf15cc934af8202 AS builder

WORKDIR /app

COPY package*.json ./
RUN npm ci --ignore-scripts

COPY tsconfig.json tsup.config.ts ./
COPY src ./src
RUN npm run build && npm prune --omit=dev

FROM node:22-alpine@sha256:0e1754758c2df4cfa3e68d59e2e1b7374bb7fd9ea6328eaaacf15cc934af8202 AS production

RUN apk -U upgrade --no-cache \
  && addgroup -g 1001 -S openai-admin \
  && adduser -S openai-admin -u 1001 -G openai-admin

WORKDIR /app

COPY --from=builder --chown=openai-admin:openai-admin /app/package.json ./
COPY --from=builder --chown=openai-admin:openai-admin /app/dist ./dist
COPY --from=builder --chown=openai-admin:openai-admin /app/node_modules ./node_modules

RUN rm -rf /usr/local/lib/node_modules/npm /usr/local/bin/npm /usr/local/bin/npx

USER openai-admin

EXPOSE 8080

HEALTHCHECK --interval=30s --timeout=10s --start-period=5s --retries=3 \
  CMD wget --no-verbose --tries=1 --spider http://localhost:8080/health || exit 1

ENV NODE_ENV=production \
    LOG_LEVEL=info \
    MCP_TRANSPORT=http \
    MCP_HTTP_PORT=8080 \
    MCP_HTTP_HOST=0.0.0.0 \
    AUTH_MODE=gateway

ARG VERSION=0.0.0
ARG COMMIT_SHA=unknown
ENV VERSION=${VERSION}

LABEL io.modelcontextprotocol.server.name="openai-admin-mcp"
LABEL io.modelcontextprotocol.server.version="${VERSION}"
LABEL description="Read-only Model Context Protocol server for the OpenAI Admin API"
LABEL org.opencontainers.image.title="openai-admin-mcp"
LABEL org.opencontainers.image.description="Read-only Model Context Protocol server for the OpenAI Admin API"
LABEL org.opencontainers.image.source="https://github.com/asachs01/openai-admin-mcp"
LABEL org.opencontainers.image.documentation="https://github.com/asachs01/openai-admin-mcp/blob/main/README.md"
LABEL org.opencontainers.image.url="https://github.com/asachs01/openai-admin-mcp/pkgs/container/openai-admin-mcp"
LABEL org.opencontainers.image.vendor="Aaron Sachs"
LABEL org.opencontainers.image.licenses="MIT"
