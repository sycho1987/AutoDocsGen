import react from '@vitejs/plugin-react'
import { defineConfig, loadEnv } from 'vite'

// https://vite.dev/config/
export default defineConfig(({ mode }) => {
  // 웹은 API를 같은 출처의 상대 경로(/api/v1, /uploads)로 부른다. 개발 서버(5173)에서는 아래 프록시가 API 서버로 넘겨 준다.
  const env = loadEnv(mode, process.cwd(), '')
  const target = env.VITE_PROXY_TARGET || 'http://localhost:3001'
  return {
    plugins: [react()],
    server: {
      proxy: {
        '/api': target,
        '/uploads': target,
      },
    },
  }
})
