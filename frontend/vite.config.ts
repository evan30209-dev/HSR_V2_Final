import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

/**
 * 高鐵線上訂票系統 V2 Vite 設定
 * 所有前端 API 請求統一走相對路徑 /api/...，由本機代理轉送至 Flask 後端。
 */
export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:5000',
        changeOrigin: true,
      },
    },
  },
});
