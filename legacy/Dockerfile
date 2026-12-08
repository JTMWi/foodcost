FROM node:24-alpine@sha256:c20202e30389495313c0525dea9595a486ff2b09dda6bdf40bf95706e2498a54

ENV NODE_ENV=production
WORKDIR /app

COPY package.json ./
RUN npm install --omit=dev --no-audit --no-fund

COPY server.js api.js openapi.js inventory.js barcode.js nutrition.js allergen.js importer.js brand.js backup.js zipfile.js backup-remote.js history.js pricehist.js invoice.js invoice-read.js secret.js twofactor.js txgate.js reports.js ./
COPY public ./public

# SQLite database lives here; mount a volume to keep it.
RUN mkdir -p /data && chown node:node /data
VOLUME /data

EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s \
  CMD wget -qO- http://127.0.0.1:3000/healthz || exit 1

USER node
CMD ["node", "server.js"]
