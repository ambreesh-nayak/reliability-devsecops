FROM node:24-alpine
RUN rm -rf /usr/local/lib/node_modules/npm /usr/local/bin/npm /usr/local/bin/npx \
    && mkdir /data && touch /data/.keep && chown -R node:node /data
WORKDIR /app
COPY --chown=node:node src/ ./src/
ENV NODE_ENV=production
USER node
CMD ["node","src/dashboard.js"]
