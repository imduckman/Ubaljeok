import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

export default defineConfig({
  plugins: [react()],
  server: {
    proxy: {
      '/api': {
        target: process.env.UBALJEOK_API_PROXY_TARGET ?? 'http://localhost',
        // 브라우저 Origin과 비교할 공개 Host·포트를 Nginx/API까지 보존한다.
        changeOrigin: false,
      },
    },
  },
})
