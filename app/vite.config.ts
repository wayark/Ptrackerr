import react from '@vitejs/plugin-react'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  plugins: [react()],
  server: { proxy: { '/api': 'http://127.0.0.1:3000' } },
  // The globe is a separate chunk, loaded after the list: its size is expected.
  // Nothing inlined: the security policy refuses data: fonts.
  build: { chunkSizeWarningLimit: 2500, assetsInlineLimit: 0 },
  test: { environment: 'jsdom', include: ['test/*.test.{ts,tsx}'] },
})
