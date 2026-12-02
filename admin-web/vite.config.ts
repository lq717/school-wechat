import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import { exemptionMaterialsPreview } from '../tests/fixtures/exemption-materials/vite-plugin.mts'
import { fileURLToPath } from 'node:url'
export default defineConfig({
  plugins: [vue(), exemptionMaterialsPreview()],
  server: {
    port: 5173,
    fs: { allow: [fileURLToPath(new URL('..', import.meta.url))] },
  },
  build: { chunkSizeWarningLimit: 1200 },
})
