# Browser development preview. Native examination protections run in the Android app.
FROM node:24.22.3-bookworm-slim AS build-stage

WORKDIR /app
RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates git \
    && rm -rf /var/lib/apt/lists/*

# Both file: Cordova plugins must exist before npm installs the locked dependencies.
COPY . .
RUN npm ci --no-audit --no-fund

ARG BUILD_REVISION=unknown
ENV DOKIMOS_SOURCE_REVISION=${BUILD_REVISION} \
    NODE_ENV=development \
    NG_BUILD_MAX_WORKERS=2 \
    CI=true

# The development configuration keeps the browser SQLite/file providers. Ionic's
# build hook also copies the required WASM and media assets into the output.
RUN npm run translations \
    && npm run build

FROM nginx:1.28-alpine AS serve-stage

COPY --from=build-stage /app/www /usr/share/nginx/html
COPY nginx.conf /etc/nginx/conf.d/default.conf

EXPOSE 8080
HEALTHCHECK --interval=10s --timeout=4s --start-period=5s \
    CMD wget -q -O /dev/null http://127.0.0.1:8080/assets/env.json || exit 1
