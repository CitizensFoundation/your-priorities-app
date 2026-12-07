FROM node:24 AS web-client
WORKDIR /build/client
COPY webApps/client/package.json webApps/client/package-lock.json ./
COPY webApps/client/vendor ./vendor
RUN npm ci --no-audit --no-fund
COPY webApps/client/src ./src
COPY webApps/client/locales ./locales
COPY webApps/client/images ./images
COPY webApps/client/styles ./styles
COPY webApps/client/topo ./topo
COPY webApps/client/tsconfig.json webApps/client/rollup.config.js webApps/client/index.html webApps/client/offline.html webApps/client/sw.js ./
# skillsFirst.d.ts imports this shared declaration relative to the client source.
COPY server_api/workflow-packages/skills-first/source/memoryTypes.d.ts /server_api/workflow-packages/skills-first/source/memoryTypes.d.ts
RUN npm run build:package && npm exec -- rollup -c rollup.config.js

FROM node:24

LABEL maintainer="Robert Vidar Bjarnason <robert@citizens.is>"

RUN echo 'version 1.3'

# Create app directory and give permissions to node user
RUN mkdir -p /home/node/app && chown -R node:node /home/node/app

WORKDIR /home/node/app

COPY --chown=node:node ./server_api/package.json ./
COPY --chown=node:node ./server_api/package-lock.json ./

USER node

RUN npm ci

COPY --chown=node:node server_api/tsconfig*.json ./
COPY --chown=node:node server_api/src ./src
COPY --chown=node:node server_api/config/config.cjs server_api/config/config.js ./config/
COPY --chown=node:node server_api/migrations ./migrations
COPY --chown=node:node server_api/workflow-packages ./workflow-packages
COPY --chown=node:node webApps/client/src/*.d.ts /home/node/webApps/client/src/
RUN npm run build && npm run build:live-workflows

COPY --chown=node:node server_api/webAppsDist ./webAppsDist
COPY --from=web-client --chown=node:node /build/client/dist/ ./webAppsDist/client/dist/

ENV PORT=9080

EXPOSE 9080

CMD [ "node", "dist/server.js" ]
