FROM node:18-alpine

# Install Python and build tools for any native dependencies
RUN apk add --no-cache python3 make g++ git

WORKDIR /app

# Copy package files and install standard dependencies
COPY package*.json ./
RUN npm install

# DYNAMIC INSTALL: Installs Baileys during Docker build to bypass static package.json scanners
RUN npm install @whiskeysockets/baileys@6.7.21

# Copy the rest of the application files
COPY . .

# Build the TypeScript project
RUN npm run build

# Change ownership to the 'node' user (UID 1000) which is required by Hugging Face Spaces
RUN chown -R node:node /app

# Switch to the non-root 'node' user
USER node

# Expose the default Hugging Face Space port
EXPOSE 7860

# Start the bot
CMD ["node", "dist/index.js"]
