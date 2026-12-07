FROM node:24
MAINTAINER Robert Vidar Bjarnason <robert@citizens.is>

RUN echo 'version 9.0'

RUN mkdir -p /home/node/app/node_modules && chown -R node:node /home/node/app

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
RUN npm run build

CMD [ "node", "--optimize_for_size", "--max_old_space_size=960", "dist/services/workers/main.cjs" ]
