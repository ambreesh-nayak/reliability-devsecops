FROM node:24-alpine
# Only the Node runtime is needed. Exclude npm and its transitive dependencies.
RUN rm -rf /usr/local/lib/node_modules/npm /usr/local/bin/npm /usr/local/bin/npx
WORKDIR /app
COPY --chown=node:node src/server.js src/budget.js src/snapshot-route.js ./src/
ENV NODE_ENV=production
USER node
EXPOSE 8080
HEALTHCHECK --interval=15s --timeout=4s CMD ["node","-e","fetch('http://127.0.0.1:8080/readyz').then(r=>process.exit(r.ok?0:1))"]
CMD ["node","src/server.js"]
