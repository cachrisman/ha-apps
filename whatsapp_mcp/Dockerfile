# Upstream image is Debian bookworm with the whatsapp-mcp binary at /usr/local/bin.
# BUILD_FROM is ignored on purpose: we build on the upstream multi-arch image.
ARG BUILD_FROM
FROM ghcr.io/sealjay/mcp-whatsapp:0.9.0

USER root
RUN apt-get update \
    && apt-get install -y --no-install-recommends nginx jq \
    && rm -rf /var/lib/apt/lists/*

COPY nginx.conf.tpl /etc/nginx/whatsapp.conf.tpl
COPY run.sh /run.sh
RUN chmod 0755 /run.sh

WORKDIR /data
ENTRYPOINT []
CMD ["/run.sh"]
