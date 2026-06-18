import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// During `vite dev`, proxy /api to the local wrangler Pages Functions server
// so the frontend and the serverless backend behave exactly like production.
export default defineConfig({
  plugins: [react()],
  server: {
    proxy: {
      '/api': 'http://127.0.0.1:8788'
    }
  }
})
