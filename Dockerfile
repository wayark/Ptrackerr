FROM node:24-slim AS base
WORKDIR /app
# Same version as "packageManager" in package.json.
RUN npm install --global pnpm@12.29.0
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY backend/package.json backend/
COPY shared/package.json shared/
COPY app/package.json app/

FROM base AS app
RUN pnpm install --frozen-lockfile --filter app...
COPY shared shared
COPY app app
RUN pnpm --filter app build

FROM base AS backend
RUN pnpm install --frozen-lockfile --prod --filter backend...
COPY shared shared
COPY backend/src backend/src

FROM node:24-slim
ENV NODE_ENV=production HOST=0.0.0.0 PORT=3000 DATABASE_PATH=/data/ptrackerr.sqlite
WORKDIR /app
COPY --from=backend /app ./
COPY --from=app /app/app/dist app/dist
# A named volume mounted here inherits this owner.
RUN mkdir /data && chown node:node /data
USER node
VOLUME /data
EXPOSE 3000
HEALTHCHECK --interval=1m --timeout=5s --start-period=20s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:' + process.env.PORT + '/api/live').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
CMD ["node", "backend/src/main.ts"]
