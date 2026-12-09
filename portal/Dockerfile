FROM node:24-bookworm-slim
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY server.mjs db.mjs postgres.mjs portal-storage.mjs mail.mjs documents.mjs checklists.mjs ./
COPY migrations ./migrations
COPY public ./public
RUN mkdir -p /data && chown node:node /data
ENV NODE_ENV=production HOST=0.0.0.0 PORT=4317 PORTAL_DB_PATH=/data/portal.sqlite
USER node
EXPOSE 4317
CMD ["node", "server.mjs"]
