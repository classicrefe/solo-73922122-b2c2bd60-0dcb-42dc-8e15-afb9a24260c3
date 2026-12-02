import { defineConfig } from 'vite';

// 开发与预览服务器均监听 0.0.0.0，方便 Docker Compose 端口映射与容器内访问。
export default defineConfig({
  server: {
    host: '0.0.0.0',
    port: 5173,
    strictPort: true,
  },
  preview: {
    host: '0.0.0.0',
    port: 4173,
    strictPort: true,
  },
  build: {
    outDir: 'dist',
    target: 'es2020',
    sourcemap: false,
  },
});
