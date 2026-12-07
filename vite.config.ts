import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'

const base = process.env.BASE_PATH || '/'
const icons = ['icon-192.png', 'icon-512.png', 'icon-maskable.png']
const manifest = JSON.stringify({
  id: './',
  start_url: './',
  scope: './',
  name: '每日预算 · Daily Budget',
  short_name: '每日预算',
  description: '离线记账与动态预算',
  lang: 'zh-CN',
  display: 'standalone',
  theme_color: '#17181b',
  background_color: '#17181b',
  icons: icons.map((src, i) => ({
    src,
    sizes: i ? '512x512' : '192x192',
    type: 'image/png',
    purpose: i === 2 ? 'maskable' : 'any',
  })),
})
export default defineConfig({
  base,
  test: { include: ['src/**/*.test.ts'] },
  plugins: [
    react(),
    {
      name: 'daily-budget-offline',
      configureServer(server) {
        server.middlewares.use(base + 'manifest.webmanifest', (_, res) => {
          res.setHeader('Content-Type', 'application/manifest+json')
          res.end(manifest)
        })
      },
      enforce: 'post',
      generateBundle(_, bundle) {
        const assets = [...Object.keys(bundle), ...icons, 'manifest.webmanifest']
        const template = readFileSync('scripts/sw.template.js', 'utf8')
        const hash = createHash('sha256')
          .update(manifest)
          .update(template)
          .update(JSON.stringify(assets))
        for (const file of Object.values(bundle))
          hash.update(file.type === 'chunk' ? file.code : file.source)
        for (const name of icons) hash.update(readFileSync('public/' + name))
        const worker = template
          .replace('__ASSET_LIST__', JSON.stringify(assets))
          .replace('__BUILD_HASH__', hash.digest('hex').slice(0, 16))
        this.emitFile({ type: 'asset', fileName: 'manifest.webmanifest', source: manifest })
        this.emitFile({ type: 'asset', fileName: 'sw.js', source: worker })
      },
    },
  ],
})
