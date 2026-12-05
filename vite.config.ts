import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath, URL } from 'node:url';

/**
 * محرّك الجهاز يستورد worker/index.js نفسه. مسارات الأرشفة/OCR فيه
 * تستخدم وحدات أصلية (sharp/mupdf/archiver) لا تعمل في المتصفح؛
 * تُستبدل عند البناء ببديل يرمي رسالة عربية واضحة، فلا تُحزَم بايتات
 * أصلية داخل التطبيق ولا يتعطّل البناء.
 */
const serverOnly = fileURLToPath(new URL('./src/lib/local-engine/server-only.js', import.meta.url));

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: [{ find: /^(sharp|mupdf|tesseract\.js|archiver)$/, replacement: serverOnly }],
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
  },
  server: {
    host: '0.0.0.0',
    port: 5173,
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:8787',
        changeOrigin: false,
      },
    },
  },
});
