FROM node:24.19.0-bookworm-slim AS build
WORKDIR /source
ENV NEXT_TELEMETRY_DISABLED=1
COPY package.json package-lock.json .npmrc ./
RUN npm ci --no-audit
COPY . .
ARG API_URL=http://api:8080
ENV API_URL=$API_URL
RUN npm run build

FROM node:24.19.0-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 HOSTNAME=0.0.0.0 PORT=3000
COPY --from=build /source/.next/standalone ./
COPY --from=build /source/.next/static ./.next/static
USER node
EXPOSE 3000
CMD ["node", "server.js"]
