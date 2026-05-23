FROM node:22-alpine

WORKDIR /app

COPY package*.json ./
RUN npm ci --omit=dev

COPY server.js ./

ENV PORT=4000
ENV DATA_FILE=/app/data/tautiba_datacube.ttl
EXPOSE 4000

CMD ["npm", "start"]
