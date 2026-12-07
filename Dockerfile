FROM node:24-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund
COPY index.html ./
COPY scripts/build.mjs ./scripts/build.mjs
COPY src ./src
COPY assets ./assets
COPY vendor ./vendor
RUN node scripts/build.mjs

FROM node:24-bookworm-slim
ENV NODE_ENV=production HOST=0.0.0.0 PORT=8080 DRAW_DATA_DIR=/data/ledger DRAW_BACKUP_DIR=/backups
WORKDIR /app
RUN mkdir -p /data/ledger /backups && chown -R node:node /app /data /backups
COPY --from=build --chown=node:node /app/node_modules ./node_modules
COPY --from=build --chown=node:node /app/dist ./dist
COPY --chown=node:node backend ./backend
COPY --chown=node:node deployment/admin*.js deployment/admin.html ./deployment/
COPY --chown=node:node artifacts/RewardVault.json artifacts/TaxTreasury.json artifacts/VoucherRewardVault.json ./artifacts/
COPY --chown=node:node scripts/restore-backup.cjs scripts/check-rpc.cjs ./scripts/
USER node
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 CMD node -e "fetch('http://127.0.0.1:8080/healthz').then(r=>{if(!r.ok)process.exit(1)}).catch(()=>process.exit(1))"
CMD ["node","backend/start.cjs"]
