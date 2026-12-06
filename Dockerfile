FROM node:24-alpine

ENV NODE_ENV=production
WORKDIR /app

COPY package.json ./
RUN npm install --omit=dev --no-audit --no-fund

COPY server.js ./
COPY public ./public

# Optional: bundle the spreadsheet-import library so imports also work offline.
#   docker build --build-arg VENDOR_XLSX=true -t foodcost .
ARG VENDOR_XLSX=false
RUN if [ "$VENDOR_XLSX" = "true" ]; then \
      U=https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js && \
      mkdir -p public/vendor && \
      node -e "fetch(process.argv[1]).then(r=>{if(!r.ok)throw new Error(r.status);return r.text()}).then(t=>require('fs').writeFileSync('public/vendor/xlsx.full.min.js',t))" "$U" && \
      sed -i "s#$U#/vendor/xlsx.full.min.js#" public/index.html; \
    fi

# SQLite database lives here; mount a volume to keep it.
RUN mkdir -p /data && chown node:node /data
VOLUME /data

EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s \
  CMD wget -qO- http://127.0.0.1:3000/healthz || exit 1

USER node
CMD ["node", "server.js"]
