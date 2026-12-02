# 齿轮调校前后对照页 —— 生产镜像
# 多阶段：安装依赖 → 类型检查 + Vite 构建 → 用 Vite preview 提供 dist 静态产物
FROM node:22-alpine AS build
WORKDIR /app

# 先拷依赖清单，利用 Docker 层缓存
COPY package.json package-lock.json* ./
RUN if [ -f package-lock.json ]; then npm ci --no-audit --no-fund; else npm install --no-audit --no-fund; fi

COPY tsconfig.json vite.config.ts index.html ./
COPY src ./src

RUN npm run build

# 运行阶段：仅保留 node_modules（含 vite）与构建产物
FROM node:22-alpine AS serve
WORKDIR /app
ENV NODE_ENV=production
COPY package.json ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
EXPOSE 4173
# 容器内监听 0.0.0.0:4173；compose 把宿主机 5173/4173 都映射到该端口
CMD ["node", "node_modules/vite/bin/vite.js", "preview", "--host", "0.0.0.0", "--port", "4173", "--strictPort"]
