FROM node:20-alpine

ENV NODE_ENV=production \
    PORT=3000 \
    DATA_DIR=/app/data

WORKDIR /app
COPY package.json server.js ./
COPY public ./public
COPY scripts ./scripts

# Carpeta de datos (registros + certificaciones) propiedad del usuario sin privilegios
RUN mkdir -p /app/data/certificaciones && chown -R node:node /app/data
USER node

EXPOSE 3000
VOLUME ["/app/data"]

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD wget -qO- http://127.0.0.1:3000/api/salud || exit 1

CMD ["node", "server.js"]
