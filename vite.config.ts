import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { resolve } from 'path';
import { readFileSync } from 'fs';
import { fileURLToPath } from 'url';

const projectRoot = fileURLToPath(new URL('.', import.meta.url));
const packageJson = JSON.parse(readFileSync(resolve(projectRoot, 'package.json'), 'utf8')) as { version: string };

// 渲染进程（React）的 Vite 配置
export default defineConfig({
  plugins: [react()],
  root: resolve(projectRoot, 'src'),
  base: './',
  define: {
    __APP_VERSION__: JSON.stringify(packageJson.version),
  },
  build: {
    outDir: resolve(projectRoot, 'dist/renderer'),
    emptyOutDir: true,
  },
  server: {
    port: 5173,
    host: '127.0.0.1', // 直接用 IP 避免 localhost 解析问题
  },
});
