# Этап 1: Сборка фронтенда
#FROM node:20-alpine AS build
#WORKDIR /app
#COPY package*.json ./
#RUN npm install --include=optional && npm install --no-save --package-lock=false @rollup/rollup-linux-arm64-musl@4.68.3
#COPY . .
#RUN npm run build

# Этап 2: Запуск сервера из server.mjs
#FROM node:20-alpine
#WORKDIR /app
#COPY --from=build /app/dist ./dist
#COPY server.mjs ./
# EXPOSE 80
# CMD ["node", "server.mjs"]


# Фронтенд BANANA — самостоятельная страница: index.html + preview.js + preview.css.
# Vite-сборка не нужна: ES-модулей нет, а vite build не копирует обычные
# <script src> без type="module" — из-за этого preview.js терялся из dist.
FROM node:20-alpine
WORKDIR /app
COPY index.html preview.js preview.css ./dist/
COPY server.mjs ./
EXPOSE 80
CMD ["node", "server.mjs"]
