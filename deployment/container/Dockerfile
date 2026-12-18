FROM ghcr.io/easyrentbali/flowplan@sha256:104fe45d6f29661789472aea23b4c88ca6b3adb9343efd1a9e38b652a2b261ea
USER root
RUN apt-get update && apt-get install -y --no-install-recommends redis-server && rm -rf /var/lib/apt/lists/*
COPY --chown=node:node start.mjs /app/cf-start.mjs
COPY --chown=node:node public-source/ /app/public/source/
USER node
ENTRYPOINT ["node", "/app/cf-start.mjs"]
