FROM node:22-alpine AS frontend-builder
WORKDIR /frontend
COPY frontend/package*.json ./
RUN npm ci
COPY frontend ./
ARG MAX_UPLOAD_MB=15
RUN VITE_USE_MOCK=false VITE_MAX_UPLOAD_MB=$MAX_UPLOAD_MB npm run build

FROM nginx:1.27-alpine
COPY infra/nginx/security-headers.conf /etc/nginx/snippets/security-headers.conf
COPY infra/nginx/default.conf /etc/nginx/templates/default.conf.template
COPY infra/nginx/15-upload-limit.envsh /docker-entrypoint.d/15-upload-limit.envsh
RUN sed -i 's/\r$//' /docker-entrypoint.d/15-upload-limit.envsh && chmod +x /docker-entrypoint.d/15-upload-limit.envsh
COPY --from=frontend-builder /frontend/dist /usr/share/nginx/html
EXPOSE 80
