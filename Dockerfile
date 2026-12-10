FROM node:20-alpine
ENV NODE_ENV=production
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY server ./server
COPY public ./public
RUN mkdir -p /data && chown node:node /data
USER node
ENV PORT=8080 DATA_DIR=/data
# Bouwgegevens, ingevuld door GitHub Actions (zichtbaar onderaan het dashboard).
ARG GIT_SHA=onbekend
ARG BUILD_NUMBER=0
ARG BUILD_DATE=
ENV GIT_SHA=$GIT_SHA BUILD_NUMBER=$BUILD_NUMBER BUILD_DATE=$BUILD_DATE
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://localhost:8080/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "server/index.js"]
