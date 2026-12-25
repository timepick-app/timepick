# syntax=docker/dockerfile:1
# Contexte de build : la RACINE du dépôt (lock npm unique).
#   docker build -f mailbox/Dockerfile .

FROM node:22-bookworm-slim AS manifests
WORKDIR /app
COPY package.json package-lock.json ./
COPY client/package.json ./client/
COPY server/package.json ./server/
COPY shared/package.json ./shared/
COPY mailbox/package.json ./mailbox/

FROM manifests AS build
RUN npm ci --workspace mailbox --ignore-scripts
COPY mailbox/ ./mailbox/
RUN npm run build --workspace mailbox

FROM manifests AS deps
RUN npm ci --workspace mailbox --omit=dev --ignore-scripts && npm cache clean --force

FROM node:22-bookworm-slim AS runtime
ENV NODE_ENV=production
ENV PORT=3000
# curl : contrôle de santé de l'hébergeur.
RUN apt-get update && apt-get install -y --no-install-recommends curl \
  && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
WORKDIR /app/mailbox
COPY mailbox/package.json ./
COPY --from=build /app/mailbox/dist ./dist
USER node
EXPOSE 3000
CMD ["node", "dist/index.js"]
