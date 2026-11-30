import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  // Relative asset paths: works on any subpath and inside a Capacitor webview.
  base: './',
  plugins: [react()],
})
