import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'

// Vitest picks this file up instead of vite.config.js, so the Tailwind
// plugin is not needed here (tests never import CSS).
export default defineConfig({
  plugins: [react()],
  test: {
    environment: 'jsdom',
    include: ['src/**/*.test.{js,jsx}'],
    setupFiles: ['./src/test/setup.js'],
    restoreMocks: true,
    unstubEnvs: true,
  },
})
