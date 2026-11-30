FROM node:22-bookworm-slim

ENV NODE_ENV=production

RUN apt-get update \
  && apt-get install -y --no-install-recommends ca-certificates curl \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# Install production dependencies only (lockfile-exact).
COPY package*.json ./
RUN npm ci --omit=dev && npm cache clean --force

# Application code is owned by root and read-only for the runtime user;
# only the upload and conversion scratch folders are writable.
COPY . .
RUN mkdir -p /app/upload /app/tmp \
  && chown -R node:node /app/upload /app/tmp

# Never run the API as root inside the container.
USER node

EXPOSE 8080

# ECS/ALB also probe the target group; this catches process-dead cases inside the task.
HEALTHCHECK --interval=30s --timeout=5s --start-period=60s --retries=3 \
  CMD curl -fsS "http://127.0.0.1:${PORT:-8080}/health" || exit 1

# Run node directly (not via npm) so SIGTERM reaches the app and graceful shutdown runs.
CMD ["node", "src/boot.js"]
