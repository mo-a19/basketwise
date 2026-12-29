# Builds the website. The API has its own file, Dockerfile.api.
#   docker build --build-arg API_ORIGIN=http://api:4000 -t basketwise-web .
FROM node:24-slim AS deps
WORKDIR /app
COPY package.json package-lock.json ./
COPY packages/core/package.json packages/core/
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
COPY apps/extension/package.json apps/extension/
RUN npm ci

FROM deps AS source
COPY . .

FROM source AS web
ARG API_ORIGIN
ENV API_ORIGIN=$API_ORIGIN NEXT_TELEMETRY_DISABLED=1
RUN test -n "$API_ORIGIN" && npm run build -w @basketwise/web && chown -R node:node apps/web/.next
ENV NODE_ENV=production
USER node
EXPOSE 3000
CMD ["npm", "run", "start", "-w", "@basketwise/web"]
