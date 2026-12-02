import type { Plugin } from 'vite'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
// Local fixture server only. No cloud requests are intercepted and no production code imports these files.
export function exemptionMaterialsPreview(): Plugin {
  const files = new Map([
    ['sample.pdf', 'application/pdf'],
    ['sample.png', 'image/png'],
    ['sample.jpg', 'image/jpeg'],
    ['preview.js', 'text/javascript'],
  ])
  return {
    name: 'local-exemption-materials',
    apply: 'serve',
    transformIndexHtml() {
      return [
        {
          tag: 'script',
          attrs: {
            type: 'module',
            src: '/__local-exemption-materials/preview.js',
          },
          injectTo: 'head-prepend',
        },
      ]
    },
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const name =
          req.url?.split('?')[0].replace('/__local-exemption-materials/', '') ||
          ''
        if (
          !req.url?.startsWith('/__local-exemption-materials/') ||
          !files.has(name)
        )
          return next()
        res.setHeader('Content-Type', files.get(name)!)
        res.setHeader('Cache-Control', 'no-store')
        res.end(readFileSync(fileURLToPath(new URL(name, import.meta.url))))
      })
    },
  }
}
