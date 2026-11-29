# syntax=docker/dockerfile:1
# Staging-only launch container; build the original compiled client.
FROM node:24.22.2-slim@sha256:c86ecead9e55a5210ac1727de38a4ca840bf03dcaf34dc9749addbf383b1920c AS build
WORKDIR /app
ENV PUPPETEER_SKIP_DOWNLOAD=1
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY . .
RUN node deployment/worldview-original/build.mjs \
 && node scripts/check-worldview-public-build.mjs

FROM node:24.22.2-slim@sha256:c86ecead9e55a5210ac1727de38a4ca840bf03dcaf34dc9749addbf383b1920c
RUN apt-get update && apt-get install -y --no-install-recommends nginx ca-certificates && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund
COPY --from=build /app/dist/ dist/
COPY deployment/worldview-original/start.sh deployment/worldview-original/nginx.conf.template deployment/worldview-original/proxy.conf.template deployment/worldview-original/
COPY deployment/worldview-pilot/start.sh deployment/worldview-pilot/start.sh
COPY build/embed-framing.js build/http-headers.js build/
COPY server/standalone/worldview/ server/standalone/worldview/
COPY server/standalone/portal-framing.js server/standalone/
USER node
ENV GEV_KEY_SETUP_TRUSTED_PEERS=none
ENV PORT=8080
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=4s --start-period=10s CMD ["node","-e","fetch('http://127.0.0.1:'+process.env.PORT+'/healthz').then(r=>process.exit(+!r.ok),()=>process.exit(1))"]
CMD ["bash","deployment/worldview-original/start.sh"]
