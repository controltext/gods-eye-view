# Railway production image. Keep the root Dockerfile for local development.
FROM node:24.22.2-slim@sha256:c86ecead9e55a5210ac1727de38a4ca840bf03dcaf34dc9749addbf383b1920c
ENV PUPPETEER_SKIP_DOWNLOAD=1
WORKDIR /app
RUN chown node:node /app
USER node
COPY --chown=node:node package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY --chown=node:node . .
# Build with no provider credentials. Keep credential values in runtime variables.
RUN npm run build
ENV NODE_ENV=production
ENV GEV_KEY_SETUP_TRUSTED_PEERS=none
ENV PORT=8080
EXPOSE 8080
CMD ["node", "server/standalone/production.mjs"]
