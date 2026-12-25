FROM node:22-alpine
ENV NODE_ENV=production
WORKDIR /app
COPY package.json ./package.json
COPY server.js ./server.js
COPY src ./src
COPY integrations ./integrations
COPY public ./public
COPY scripts ./scripts
USER node
EXPOSE 8080
CMD ["node", "server.js"]