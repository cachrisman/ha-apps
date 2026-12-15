# Home Assistant local add-on image for kinder-portal.
# (The separate-hardware / docker-compose build uses app/Dockerfile instead.)
# Post-2026.04 Supervisor no longer injects BUILD_FROM, so we pin an explicit base.
FROM node:20-alpine

# bashio lets run.sh read add-on options from /data/options.json. Its
# internals (/usr/lib/bashio/api.sh) shell out to curl for supervisor API
# calls — without curl, every bashio::config lookup silently resolves to an
# empty string instead of erroring, which is much harder to notice than a
# crash.
RUN apk add --no-cache bash jq curl \
 && wget -qO- https://github.com/hassio-addons/bashio/archive/refs/tags/v0.16.2.tar.gz | tar -xz -C /tmp \
 && mv /tmp/bashio-0.16.2/lib /usr/lib/bashio \
 && ln -s /usr/lib/bashio/bashio.sh /usr/bin/bashio

WORKDIR /app
COPY app/package*.json ./
# better-sqlite3 is a native module with no prebuilt musl/arm64 binary, so it
# compiles via node-gyp at install time — needs python3/make/g++. Install them
# as a virtual package and drop them after to keep the image small.
RUN apk add --no-cache --virtual .build-deps python3 make g++ \
 && npm ci --omit=dev \
 && apk del .build-deps
COPY app/ ./

# Seed template used by run.sh on first launch if no kids.json exists yet.
COPY kids.json.example /kids.json.example
COPY run.sh /run.sh
RUN chmod a+x /run.sh

EXPOSE 3000
CMD ["/run.sh"]
