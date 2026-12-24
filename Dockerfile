# Single-origin production image serving both the built React dashboard and Express API.
# Default command starts the full app (dist/index.js).
# For the standalone Demo deployment, override the command with: node dist/demo.js

FROM node:22-alpine AS build-frontend
WORKDIR /app/frontend
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci
COPY frontend/ ./
RUN npm run build

FROM node:22-alpine AS build-backend
WORKDIR /app/backend
COPY backend/package.json backend/package-lock.json ./
RUN npm ci
COPY backend/tsconfig.json backend/tsconfig.build.json ./
COPY backend/src ./src
RUN npm run build

FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production
ENV STATIC_DIR=/app/public
ENV PORT=3001

COPY backend/package.json backend/package-lock.json ./
RUN npm ci --omit=dev
COPY --from=build-backend /app/backend/dist ./dist
COPY --from=build-frontend /app/frontend/dist ./public

USER node
EXPOSE 3001
CMD ["node", "dist/index.js"]
