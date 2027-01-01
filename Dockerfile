# The new foodcost app: the API server plus the built phone, inventory, shift planning and back office apps, in one image.
# The server's packages run as TypeScript source (Node 24 strips the types), so the
# workspace keeps its layout and only production dependencies are installed.
ARG NODE_IMAGE=node:24.24.0-alpine@sha256:0b019592717d952c939500c73f855a8441f7b6d0b9ad4b4cdcaf086c7de477c4
FROM ${NODE_IMAGE} AS build
WORKDIR /src
RUN corepack enable
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc ./
COPY apps/server/package.json apps/server/
COPY apps/web/package.json apps/web/
COPY apps/inventory/package.json apps/inventory/
COPY apps/shifts/package.json apps/shifts/
COPY apps/rentout/package.json apps/rentout/
COPY apps/admin/package.json apps/admin/
COPY apps/screen/package.json apps/screen/
COPY apps/preview/package.json apps/preview/
COPY packages/auth/package.json packages/auth/
COPY packages/backup/package.json packages/backup/
COPY packages/costing/package.json packages/costing/
COPY packages/db/package.json packages/db/
COPY packages/importer/package.json packages/importer/
COPY packages/kitchen/package.json packages/kitchen/
COPY packages/staff/package.json packages/staff/
COPY packages/shifts/package.json packages/shifts/
COPY packages/tasks/package.json packages/tasks/
COPY packages/stock/package.json packages/stock/
COPY packages/mail/package.json packages/mail/
COPY packages/accounting/package.json packages/accounting/
COPY packages/floor/package.json packages/floor/
COPY packages/quotes/package.json packages/quotes/
COPY packages/rental/package.json packages/rental/
COPY packages/requests/package.json packages/requests/
COPY packages/mealplan/package.json packages/mealplan/
COPY packages/foodsafety/package.json packages/foodsafety/
COPY packages/online/package.json packages/online/
COPY packages/partners/package.json packages/partners/
COPY packages/loyalty/package.json packages/loyalty/
COPY packages/push/package.json packages/push/
COPY packages/media/package.json packages/media/
COPY packages/till/package.json packages/till/
COPY packages/till-contract/package.json packages/till-contract/
COPY packages/api-contract/package.json packages/api-contract/
COPY packages/template-css/package.json packages/template-css/
COPY packages/ui/package.json packages/ui/
RUN pnpm install --frozen-lockfile
COPY tsconfig.base.json turbo.json ./
COPY scripts/copy-fonts.mjs scripts/
COPY apps ./apps
COPY packages ./packages
RUN pnpm --filter @foodcost/web --filter @foodcost/inventory --filter @foodcost/shifts --filter @foodcost/rentout --filter @foodcost/admin --filter @foodcost/screen build

FROM ${NODE_IMAGE}
ARG BUILD_SHA=""
ENV NODE_ENV=production \
  BUILD_SHA=${BUILD_SHA}
WORKDIR /app
RUN corepack enable
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc ./
COPY --from=build /src/apps/server/package.json apps/server/
COPY --from=build /src/packages/auth/package.json packages/auth/
COPY --from=build /src/packages/backup/package.json packages/backup/
COPY --from=build /src/packages/costing/package.json packages/costing/
COPY --from=build /src/packages/db/package.json packages/db/
COPY --from=build /src/packages/importer/package.json packages/importer/
COPY --from=build /src/packages/kitchen/package.json packages/kitchen/
COPY --from=build /src/packages/staff/package.json packages/staff/
COPY --from=build /src/packages/shifts/package.json packages/shifts/
COPY --from=build /src/packages/tasks/package.json packages/tasks/
COPY --from=build /src/packages/stock/package.json packages/stock/
COPY --from=build /src/packages/mail/package.json packages/mail/
COPY --from=build /src/packages/accounting/package.json packages/accounting/
COPY --from=build /src/packages/floor/package.json packages/floor/
COPY --from=build /src/packages/quotes/package.json packages/quotes/
COPY --from=build /src/packages/rental/package.json packages/rental/
COPY --from=build /src/packages/requests/package.json packages/requests/
COPY --from=build /src/packages/mealplan/package.json packages/mealplan/
COPY --from=build /src/packages/foodsafety/package.json packages/foodsafety/
COPY --from=build /src/packages/online/package.json packages/online/
COPY --from=build /src/packages/partners/package.json packages/partners/
COPY --from=build /src/packages/loyalty/package.json packages/loyalty/
COPY --from=build /src/packages/push/package.json packages/push/
COPY --from=build /src/packages/media/package.json packages/media/
COPY --from=build /src/packages/till/package.json packages/till/
COPY --from=build /src/packages/till-contract/package.json packages/till-contract/
COPY --from=build /src/packages/api-contract/package.json packages/api-contract/
COPY --from=build /src/packages/template-css/package.json packages/template-css/
COPY --from=build /src/packages/ui/package.json packages/ui/
# Better Auth lists test and front-end tools as optional peers (vitest with its bundler and CSS
# tools, React), so pnpm installs them with the production packages. The server never loads them.
# CI's docker job starts this image and signs up, so a removal that something needs fails there.
# (One RUN: files removed in a later layer would still be in the image.)
RUN pnpm install --prod --frozen-lockfile --filter "@foodcost/server..." && pnpm store prune && rm -rf /root/.cache /root/.local/share/pnpm \
 && cd node_modules/.pnpm && rm -rf vitest@* @vitest+* vite@* rolldown@* @rolldown+* @oxc-project+* lightningcss* postcss@* \
      chai@* assertion-error@* expect-type@* tinybench@* tinyexec@* tinyglobby@* fdir@* picomatch@* magic-string@* \
      why-is-node-running@* es-module-lexer@* estree-walker@* @jridgewell+* source-map-js@* @types+* undici-types@* \
      react@* react-dom@* scheduler@*
COPY --from=build /src/apps/server/src apps/server/src
COPY --from=build /src/packages/auth/src packages/auth/src
COPY --from=build /src/packages/backup/src packages/backup/src
COPY --from=build /src/packages/costing/src packages/costing/src
COPY --from=build /src/packages/db/src packages/db/src
COPY --from=build /src/packages/importer/src packages/importer/src
COPY --from=build /src/packages/kitchen/src packages/kitchen/src
COPY --from=build /src/packages/staff/src packages/staff/src
COPY --from=build /src/packages/shifts/src packages/shifts/src
COPY --from=build /src/packages/tasks/src packages/tasks/src
COPY --from=build /src/packages/stock/src packages/stock/src
COPY --from=build /src/packages/mail/src packages/mail/src
COPY --from=build /src/packages/accounting/src packages/accounting/src
COPY --from=build /src/packages/floor/src packages/floor/src
COPY --from=build /src/packages/quotes/src packages/quotes/src
COPY --from=build /src/packages/rental/src packages/rental/src
COPY --from=build /src/packages/requests/src packages/requests/src
COPY --from=build /src/packages/mealplan/src packages/mealplan/src
COPY --from=build /src/packages/foodsafety/src packages/foodsafety/src
COPY --from=build /src/packages/online/src packages/online/src
COPY --from=build /src/packages/partners/src packages/partners/src
COPY --from=build /src/packages/loyalty/src packages/loyalty/src
COPY --from=build /src/packages/push/src packages/push/src
COPY --from=build /src/packages/media/src packages/media/src
COPY --from=build /src/packages/till/src packages/till/src
COPY --from=build /src/packages/till-contract/src packages/till-contract/src
COPY --from=build /src/packages/api-contract/src packages/api-contract/src
COPY --from=build /src/packages/template-css/src packages/template-css/src
COPY --from=build /src/packages/ui/src packages/ui/src
COPY --from=build /src/apps/web/dist apps/web/dist
COPY --from=build /src/apps/inventory/dist apps/inventory/dist
COPY --from=build /src/apps/shifts/dist apps/shifts/dist
COPY --from=build /src/apps/rentout/dist apps/rentout/dist
COPY --from=build /src/apps/admin/dist apps/admin/dist
COPY --from=build /src/apps/screen/dist apps/screen/dist

# The SQLite database and backups live here; mount a volume to keep them.
RUN mkdir -p /data && chown node:node /data
VOLUME /data
ENV SQLITE_PATH=/data/foodcost.db \
    WEB_ROOT=/app/apps/web/dist \
    INVENTORY_ROOT=/app/apps/inventory/dist \
    SHIFTS_ROOT=/app/apps/shifts/dist \
    RENT_ROOT=/app/apps/rentout/dist \
    ADMIN_ROOT=/app/apps/admin/dist \
    SCREEN_ROOT=/app/apps/screen/dist \
    PORT=3000

# The only difference between the Foodcost image and the RentOut image (ADR 0044): CI builds this file a second time
# with --build-arg START_APP=rental. Kept down here so every layer above is shared by both builds.
ARG START_APP=""
ENV START_APP=${START_APP}

EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --start-interval=2s \
  CMD wget -qO- http://127.0.0.1:3000/api/health || exit 1

USER node
CMD ["node", "--disable-warning=ExperimentalWarning", "apps/server/src/main.ts"]
