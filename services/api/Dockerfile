FROM node:22-alpine AS deps
WORKDIR /src/packages/plan-schema
COPY packages/plan-schema/package.json packages/plan-schema/package-lock.json ./
RUN npm ci
COPY packages/plan-schema/ ./
RUN npm run build

WORKDIR /src/services/api
COPY services/api/package.json services/api/package-lock.json ./
RUN npm ci

FROM node:22-alpine AS build
WORKDIR /src
COPY --from=deps /src/packages/plan-schema /src/packages/plan-schema
COPY --from=deps /src/services/api/node_modules /src/services/api/node_modules
COPY services/api /src/services/api
WORKDIR /src/services/api
RUN npm run build

FROM node:22-alpine
WORKDIR /src/services/api
ENV NODE_ENV=production
COPY --from=deps /src/packages/plan-schema /src/packages/plan-schema
COPY --from=deps /src/services/api/node_modules ./node_modules
COPY --from=build /src/services/api/dist ./dist
COPY services/api/package.json ./
COPY contracts/deployments/anvil.json /contracts/deployments/anvil.json
EXPOSE 8080
CMD ["node", "dist/index.js"]
