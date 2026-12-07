// Two independent production builds on the same origin exercise the actual SW update cycle.
import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { extname, join, resolve, sep } from 'node:path'
import { build } from 'vite'

const scope = process.env.E2E_BASE_PATH || '/DailyBudget/'
process.env.BASE_PATH = scope
const root = resolve('test-results', 'builds')
for (const version of ['initial', 'updated']) {
  await build({
    base: scope,
    logLevel: 'warn',
    build: { outDir: join(root, version), emptyOutDir: false },
    plugins:
      version === 'updated'
        ? [
            {
              name: 'update-acceptance-fixture',
              transformIndexHtml: {
                order: 'pre',
                handler: (html) =>
                  html.replace(
                    '</head>',
                    '<meta name="acceptance-release" content="updated"></head>',
                  ),
              },
            },
          ]
        : [],
  })
}

const contentTypes = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.webmanifest': 'application/manifest+json',
  '.png': 'image/png',
}
let version = 'initial'
createServer(async (request, response) => {
  const path = new URL(request.url, 'http://127.0.0.1').pathname
  if (request.method === 'POST' && ['/__release/initial', '/__release/updated'].includes(path)) {
    version = path.split('/').pop()
    response.writeHead(204).end()
    return
  }
  if (!path.startsWith(scope)) {
    response.writeHead(404).end()
    return
  }
  const folder = resolve(root, version)
  const file = resolve(folder, path.slice(scope.length) || 'index.html')
  if (!file.startsWith(folder + sep)) {
    response.writeHead(403).end()
    return
  }
  try {
    const bytes = await readFile(file)
    response
      .writeHead(200, {
        'Content-Type': contentTypes[extname(file)] || 'application/octet-stream',
        'Cache-Control': 'no-store',
      })
      .end(bytes)
  } catch {
    response.writeHead(404).end()
  }
}).listen(4287, '127.0.0.1')
