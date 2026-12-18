import { serve } from '@hono/node-server'
import { serveStatic } from '@hono/node-server/serve-static'
import type { Hono } from 'hono'
import { config } from './config'
import { log } from './log'

const clientRoot = './dist'

const isApiPath = (path: string) => path === '/api' || path.startsWith('/api/')

/**
 * Serves `app` on `PORT`, with the built React app beside it. Unknown non-API paths fall back to
 * index.html for client routing.
 */
export const serveQuoting = (app: Hono): void => {
  const serveClientShell = serveStatic({ root: clientRoot, path: 'index.html' })
  app.use('*', serveStatic({ root: clientRoot }))
  app.get('*', (c, next) => (isApiPath(c.req.path) ? next() : serveClientShell(c, next)))

  serve({ fetch: app.fetch, port: config.server.port }, (info) => {
    log.info('Quoting listening', { port: info.port })
  })
}
