# Production API container for MallMaze (AWS ECS/Fargate, GCP Cloud Run, DigitalOcean, or Render)
FROM node:20-alpine AS deps
WORKDIR /app/backend
COPY backend/package*.json ./
RUN npm ci --omit=dev

FROM node:20-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production
ENV PORT=4000

# Create non-root runtime user
RUN addgroup -S mallmaze && adduser -S mallmaze -G mallmaze

COPY --from=deps /app/backend/node_modules ./backend/node_modules
COPY backend ./backend
# Keep root assets only when DISABLE_STATIC != true (for single-service fallback)
COPY *.html service-worker.js manifest.webmanifest robots.txt sitemap.xml ./
COPY assets ./assets

RUN mkdir -p /app/uploads && chown -R mallmaze:mallmaze /app/uploads
USER mallmaze

EXPOSE 4000
HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD wget -qO- http://127.0.0.1:${PORT}/api/health || exit 1

CMD ["node", "backend/server.js"]
