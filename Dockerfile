# Dockerfile for MallMaze full-stack app (Node backend + static frontend)
FROM node:22-alpine

# Install curl for debugging and health checks
RUN apk add --no-cache curl

# Set working directory
WORKDIR /app

# Copy package manifests and install production dependencies
COPY package.json package-lock.json ./
RUN npm ci --omit=dev

# Copy backend, data, and frontend static assets
COPY . .

# Expose the port the app runs on (Render overrides PORT at runtime)
EXPOSE 4000

ENV NODE_ENV=production
ENV PORT=4000

# Start the server
CMD ["node", "backend/server.js"]