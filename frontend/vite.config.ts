import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: { port: 5173 },
  // onnxruntime-web loads its WASM runtime itself (from /public/ort); don't pre-bundle it.
  optimizeDeps: { exclude: ['onnxruntime-web'] },
})
