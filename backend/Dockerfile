FROM node:22-slim AS build
WORKDIR /app
COPY package.json package-lock.json* ./
RUN npm ci
COPY tsconfig.json ./
COPY src ./src
RUN npm run build && npm prune --omit=dev

FROM node:22-slim
ENV NODE_ENV=production
WORKDIR /app
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY package.json ./
# ビルド済みフロントエンド (任意)。IAP 配下で画面と API を同一オリジンにする場合に使う。
# 空でも構わないようディレクトリ自体はリポジトリに含めている。
COPY public ./public
USER node
EXPOSE 8081
CMD ["node", "dist/index.js"]
