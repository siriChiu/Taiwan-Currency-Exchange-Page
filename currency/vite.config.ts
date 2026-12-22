import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { viteSingleFile } from 'vite-plugin-singlefile'
import { readFileSync } from 'node:fs'
export default defineConfig(({ mode }) => ({
  // Always keep the portable build offline, even when a live .env.local exists.
  define:
    mode === 'offline'
      ? {
          'import.meta.env.VITE_MODE': JSON.stringify('demo'),
          'import.meta.env.VITE_SUPABASE_URL': JSON.stringify(''),
          'import.meta.env.VITE_SUPABASE_ANON_KEY': JSON.stringify(''),
          'import.meta.env.VITE_BANK_EMBLEM': JSON.stringify('disabled'),
        }
      : undefined,
  plugins: [
    react(),
    ...(mode === 'offline'
      ? [
          viteSingleFile({ removeViteModuleLoader: true }),
          {
            name: 'offline-attribution',
            transformIndexHtml(html: string) {
              const notices = readFileSync('public/THIRD_PARTY_NOTICES.txt', 'utf8').replaceAll('--', '—')
              return html + '\n<!--\n' + notices + '\n-->'
            },
          },
        ]
      : []),
  ],
  build: {
    outDir: mode === 'offline' ? 'offline' : 'dist',
    target: 'es2022',
    chunkSizeWarningLimit: 1100,
    copyPublicDir: mode !== 'offline',
  },
  server: { host: '127.0.0.1' },
}))
