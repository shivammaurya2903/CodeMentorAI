# Multi-stage Production Dockerfile for CodeMentorAI

# Stage 1: Build Frontend React SPA
FROM node:20-alpine AS frontend-builder
WORKDIR /app/frontend
COPY frontend/package*.json ./
RUN npm ci
COPY frontend/ ./
RUN npm run build

# Stage 2: Production Backend Server + Worker runtime
FROM node:20-alpine AS production
WORKDIR /app

ENV NODE_ENV=production
ENV PORT=5000

# Copy manifests, install production dependencies, generate Prisma client.
COPY backend/package*.json ./backend/
RUN cd backend && npm ci --omit=dev && npx prisma generate

COPY --chown=node:node backend/ ./backend/
RUN cd backend && npx prisma generate

# Copy Frontend Built Assets to Backend Static / Production Dist
COPY --from=frontend-builder --chown=node:node /app/frontend/dist ./frontend/dist

EXPOSE 5000

# Run as the unprivileged node user
USER node

CMD ["node", "backend/index.js"]
