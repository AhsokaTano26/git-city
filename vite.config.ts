import { defineConfig } from 'vite'

export default defineConfig({
  build: {
    outDir: 'dist/client',
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('node_modules/three/')) return 'three'
          if (id.includes('/src/city/')) return 'city'
          if (id.includes('highlight.js/lib/') || id.includes('highlight.js/es/common.js')) return 'syntax'
        },
      },
    },
  },
})
