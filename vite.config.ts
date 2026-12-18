import devServer from '@hono/vite-dev-server'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import { dedupe } from './vite.dedupe'

export default defineConfig({
  resolve: { dedupe },
  // The dev server may run in a container and be reached from the host through a published port,
  // so it listens on every interface, on a port that cannot drift from that mapping.
  server: { host: true, port: 5173, strictPort: true },
  plugins: [
    react(),
    tailwindcss(),
    // Dev only: Hono answers /api/*; every other path falls through to Vite's React app.
    devServer({ entry: 'server/index.ts', exclude: [/^(?!\/api(?:\/|\?|$))/] }),
  ],
})
