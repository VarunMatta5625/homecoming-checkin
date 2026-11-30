import react from '@vitejs/plugin-react'
import { defineConfig } from 'vitest/config'

// Separate from vite.config.ts so tests don't load the PWA plugin or run git. Logic tests run in node; component tests opt in to jsdom with a docblock.
export default defineConfig({
  plugins: [react()],
  define: { __APP_VERSION__: JSON.stringify('test'), __DEMO_BUNDLED__: 'true', __BUILD_DATE__: JSON.stringify('2026-11-22T00:00:00.000Z') },
  test: {
    include: ['src/**/*.test.{ts,tsx}'],
    environment: 'node',
    restoreMocks: true,
  },
})
