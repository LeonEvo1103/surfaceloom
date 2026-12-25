FROM node:22-bookworm-slim

RUN apt-get update \
  && apt-get install -y --no-install-recommends git ca-certificates \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /srv/surfaceloom

COPY LICENSE ./LICENSE
COPY scripts/clean-package-dist.mjs scripts/copy-package-license.mjs ./scripts/
COPY packages ./packages
COPY examples/reference-agent ./examples/reference-agent

RUN set -eux; \
  for pkg in core component-catalog reporter agent-loop llm-judge test browser-playwright native service; do \
    npm --prefix "packages/$pkg" ci; \
    npm --prefix "packages/$pkg" run build; \
  done; \
  npm --prefix examples/reference-agent ci --ignore-scripts; \
  chown -R node:node /srv/surfaceloom

USER node

ENTRYPOINT ["node", "examples/reference-agent/mcp/cli.mjs"]
