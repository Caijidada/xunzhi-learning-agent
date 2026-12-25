import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
export default defineConfig({
  plugins: [vue()],
  // The folder worker is loaded on demand. Discovering its dependency on first
  // use would reload the page and discard the user's in-memory folder selection.
  optimizeDeps: { include: ['ignore', '@lezer/common', '@lezer/javascript', '@lezer/java',
    '@lezer/html', '@lezer/python', '@dagrejs/dagre'] },
  server: { port: 5173, strictPort: true, proxy: { '/api': 'http://127.0.0.1:8000' } },
})
