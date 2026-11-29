# syntax=docker/dockerfile:1
FROM node:24.22.2-slim@sha256:c86ecead9e55a5210ac1727de38a4ca840bf03dcaf34dc9749addbf383b1920c AS build
WORKDIR /app
ENV PUPPETEER_SKIP_DOWNLOAD=1
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY LICENSE THIRD_PARTY_NOTICES.md ./
COPY deployment/worldview-pilot/build.mjs deployment/worldview-pilot/cesium.mjs deployment/worldview-pilot/
COPY deployment/worldview-pilot/web/ deployment/worldview-pilot/web/
RUN node deployment/worldview-pilot/build.mjs

FROM node:24.22.2-slim@sha256:c86ecead9e55a5210ac1727de38a4ca840bf03dcaf34dc9749addbf383b1920c
RUN apt-get update && apt-get install -y --no-install-recommends nginx ca-certificates && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY --from=build /app/deployment/worldview-pilot/output/ deployment/worldview-pilot/output/
COPY deployment/worldview-pilot/start.sh deployment/worldview-pilot/nginx.conf.template deployment/worldview-pilot/proxy.conf.template deployment/worldview-pilot/
COPY server/pilot/serve.mjs server/pilot/feeds.js server/pilot/nws-zone-centroids.json server/pilot/
USER node
ENV PORT=8080
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=4s --start-period=10s CMD ["node","-e","fetch('http://127.0.0.1:'+process.env.PORT+'/healthz').then(r=>process.exit(+!r.ok),()=>process.exit(1))"]
CMD ["bash","deployment/worldview-pilot/start.sh"]
