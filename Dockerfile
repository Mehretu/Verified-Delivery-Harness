# Self-contained linux/amd64 container for Sim Hours Final 2 (Sandbox run)
FROM node:24-bookworm-slim

RUN apt-get update \
  && apt-get install -y --no-install-recommends git ca-certificates \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# Install dependencies and compile TypeScript cleanly at build time (zero internet at runtime)
COPY package.json package-lock.json tsconfig.json ./
RUN npm ci

COPY config ./config
COPY src ./src
RUN npm run build

# Ensure runtime default port; Sim Hours injects PORT, SIMHOURS_WORKDIR, SIMHOURS_BUDGET_USD,
# SIMHOURS_MODEL_OPENAI_BASE_URL / SIMHOURS_MODEL_ANTHROPIC_BASE_URL, SIMHOURS_MODEL_API_KEY, SIMHOURS_GIT_REMOTE
ENV NODE_ENV=production
ENV PORT=8787
EXPOSE 8787

CMD ["node", "dist/index.js"]
