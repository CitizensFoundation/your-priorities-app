# syntax=docker/dockerfile:1
ARG NODE_IMAGE=node:24.14.0-bookworm-slim
FROM ${NODE_IMAGE} AS runtime
SHELL ["/bin/bash", "-o", "pipefail", "-c"]
RUN apt-get update && apt-get install -y --no-install-recommends \
    bash ca-certificates curl git git-lfs jq ripgrep python3 python3-venv \
    build-essential openssh-client less procps unzip xz-utils \
    docker.io iptables sudo \
  && rm -rf /var/lib/apt/lists/*
RUN npm install -g typescript@7.0.2 tsx@4.23.15 \
  && npm cache clean --force

# Use the official CLI and its platform package from the npm lockfile.
# The binary checksums below are for linux/amd64.
COPY package.json package-lock.json /opt/yp-workflow-dev/
ARG CODEX_VERSION=0.180.0
ARG CODEX_BINARY_SHA256=046cfe6da4cb02263537141873d63f8a7b457062aabc4a47d99a08c37ccec51b
ARG CODEX_BUNDLED_BWRAP_SHA256=91a245ea678a7ae642f383a22576c3c476d0d6d3e2321a553f3ed8d4d487ed74
RUN test "$(uname -m)" = x86_64 \
  && npm ci --prefix /opt/yp-workflow-dev --ignore-scripts --no-audit --no-fund \
  && ln -s /opt/yp-workflow-dev/node_modules /node_modules \
  && ln -s /node_modules/.bin/codex /usr/local/bin/codex \
  && vendor=/node_modules/@openai/codex-linux-x64/vendor/x86_64-unknown-linux-musl \
  && echo "${CODEX_BINARY_SHA256}  $vendor/bin/codex" | sha256sum -c - \
  && echo "${CODEX_BUNDLED_BWRAP_SHA256}  $vendor/codex-resources/bwrap" | sha256sum -c - \
  && test "$(codex --version)" = "codex-cli $CODEX_VERSION" \
  && npm cache clean --force

ARG IMAGE_VERSION=20261228.2
LABEL org.opencontainers.image.version="$IMAGE_VERSION"
LABEL ai.yp-live-workflow.codex.version="$CODEX_VERSION"
LABEL ai.yp-live-workflow.codex.binary-sha256="$CODEX_BINARY_SHA256"
LABEL ai.yp-live-workflow.codex.bwrap-sha256="$CODEX_BUNDLED_BWRAP_SHA256"

COPY versions.json /opt/yp-live-workflow/runtime-versions.json
COPY docker-entrypoint.sh /usr/local/bin/yp-live-workflow-codex-entrypoint
RUN chmod +x /usr/local/bin/yp-live-workflow-codex-entrypoint \
  && ln -s /node_modules/@openai/codex-linux-x64/vendor/x86_64-unknown-linux-musl/codex-resources/bwrap /usr/local/bin/bwrap \
  && bwrap --version \
  && groupadd --system --gid 10001 codex \
  && useradd --system --uid 10001 --gid codex --create-home --home-dir /home/codex --shell /bin/bash codex \
  && echo "codex ALL=(ALL) NOPASSWD:ALL" > /etc/sudoers.d/codex \
  && chmod 0440 /etc/sudoers.d/codex \
  && mkdir -p /workspace /codex-home /artifacts /cache \
  && chown -R codex:codex /home/codex /workspace /codex-home /artifacts /cache
ENV CODEX_HOME=/codex-home LANG=C.UTF-8 LC_ALL=C.UTF-8
WORKDIR /workspace
USER root
ENTRYPOINT ["/usr/local/bin/yp-live-workflow-codex-entrypoint"]
CMD ["codex", "app-server", "--listen", "stdio://"]
