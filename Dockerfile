FROM node:24-alpine
WORKDIR /app
COPY server.js temos.json ./
COPY public ./public
RUN mkdir /data && chown node:node /data
ENV DATA_DIR=/data PORT=3000
USER node
EXPOSE 3000
VOLUME /data
HEALTHCHECK --interval=30s --timeout=3s CMD wget -qO- http://127.0.0.1:3000/sveikata || exit 1
CMD ["node", "server.js"]
