import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

// Backend URL used by the dev-server proxy. Overridable via env for other setups.
const backendUrl = process.env.VITE_BACKEND_URL || 'http://localhost:8000'

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    port: 5173,
    proxy: {
      // The browser always calls same-origin "/api/..."; Vite forwards it to FastAPI.
      // This avoids CORS configuration during development.
      '/api': {
        target: backendUrl,
        changeOrigin: true,
      },
    },
  },
})
