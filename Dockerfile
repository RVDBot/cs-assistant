FROM node:22-alpine AS base

RUN apk add --no-cache libc6-compat python3 make g++

WORKDIR /app

# Install deps
FROM base AS deps
COPY package*.json ./
RUN npm ci

# Build
FROM base AS builder
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY . .
ARG GIT_SHA=dev
ENV GIT_SHA=$GIT_SHA
ARG BUILD_PATCH=
ENV BUILD_PATCH=$BUILD_PATCH
RUN npm run build

# Production runner: a clean image without build tools, running as the node user
FROM node:22-alpine AS runner
WORKDIR /app

ENV NODE_ENV=production

RUN apk add --no-cache libc6-compat su-exec && mkdir -p /app/data /app/knowledge

COPY --from=builder --chown=node:node /app/public ./public
COPY --from=builder --chown=node:node /app/.next/standalone ./
COPY --from=builder --chown=node:node /app/.next/static ./.next/static
COPY docker-entrypoint.sh /usr/local/bin/docker-entrypoint.sh

EXPOSE 3000

ENV PORT=3000
ENV HOSTNAME="0.0.0.0"
ENV DATABASE_PATH=/app/data/cs-assistant.db

ENTRYPOINT ["docker-entrypoint.sh"]
CMD ["node", "server.js"]
