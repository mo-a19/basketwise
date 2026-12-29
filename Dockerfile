# Builds both services:
#   docker build --target api -t basketwise-api .
#   docker build --target web --build-arg API_ORIGIN=http://api:4000 -t basketwise-web .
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

FROM python:3.13-slim AS api
WORKDIR /app
COPY services/pricefeed services/pricefeed
COPY apps/api-py apps/api-py
RUN pip install --no-cache-dir -r apps/api-py/requirements.txt -e "apps/api-py[ai]" && useradd --create-home api
ENV NODE_ENV=production HOST=0.0.0.0 PYTHONUNBUFFERED=1
USER api
EXPOSE 4000
CMD ["python", "-m", "basketwise_api"]

FROM source AS web
ARG API_ORIGIN
ENV API_ORIGIN=$API_ORIGIN NEXT_TELEMETRY_DISABLED=1
RUN test -n "$API_ORIGIN" && npm run build -w @basketwise/web && chown -R node:node apps/web/.next
ENV NODE_ENV=production
USER node
EXPOSE 3000
CMD ["npm", "run", "start", "-w", "@basketwise/web"]
