import { configDefaults, defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'
import type { Plugin } from 'vite'
import { handleHistoryRequest } from './api/history'
import { handleQuoteRequest } from './api/quotes'
import { handleNewsRequest } from './api/news'
import { handleEventsRequest } from './api/events'
import { handleNseListingsRequest } from './api/nseListings'
import { handleMarketCapRequest } from './api/marketCap'
import { handleIpoApiRequest } from './api/ipos'
import { handleEconomicCalendarRequest } from './api/economicCalendar'
import { handleMarketMoodRequest } from './api/marketMood'
import { handleWeekPositioningRequest } from './api/weekPositioning'

function localMarketDataApi(): Plugin {
  const handlers = new Map([
    ['/api/quotes', handleQuoteRequest],
    ['/api/history', handleHistoryRequest],
    ['/api/news', handleNewsRequest],
    ['/api/events', handleEventsRequest],
    ['/api/nseListings', handleNseListingsRequest],
    ['/api/marketCap', handleMarketCapRequest],
    ['/api/ipos', handleIpoApiRequest],
    ['/api/ipoGmpHistory', handleIpoApiRequest],
    ['/api/economicCalendar', handleEconomicCalendarRequest],
    ['/api/marketMood', handleMarketMoodRequest],
    ['/api/weekPositioning', handleWeekPositioningRequest],
  ])
  return {
    name: 'finverse-local-market-data-api',
    configureServer(server) {
      server.middlewares.use(async (request, response, next) => {
        const requestUrl = request.url
        if (!requestUrl) return next()
        const path = requestUrl.split('?')[0]
        const handler = handlers.get(path)
        if (!handler) return next()
        try {
          const result = await handler(
            new Request(`http://localhost${requestUrl}`, { method: request.method }),
          )
          response.statusCode = result.status
          result.headers.forEach((value, name) => response.setHeader(name, value))
          response.end(await result.text())
        } catch {
          response.statusCode = 500
          response.setHeader('Content-Type', 'application/json; charset=utf-8')
          response.end(JSON.stringify({ error: 'Local market-data handler failed.' }))
        }
      })
    },
  }
}

/** `/` and `/app` open Overview, so fetch its lazy chunk alongside the entry instead of after the entry runs. Low priority keeps the entry first on slow links. */
function preloadOverview(): Plugin {
  return {
    name: 'finverse-preload-overview',
    apply: 'build',
    transformIndexHtml: {
      order: 'post',
      handler(html, { bundle }) {
        const chunks = new Map(Object.values(bundle ?? {}).flatMap((output) => output.type === 'chunk' ? [[output.fileName, output] as const] : []))
        const overview = [...chunks.values()].find((chunk) => chunk.facadeModuleId?.endsWith('/src/views/Overview.tsx'))
        if (!overview) throw new Error('Overview chunk not found for preloading.')
        const graph = new Set([overview.fileName])
        for (const file of graph) for (const dependency of chunks.get(file)?.imports ?? []) graph.add(dependency)
        const pending = (file: string) => !html.includes(`/${file}"`)
        const styles = [...graph].flatMap((file) => [...(chunks.get(file)?.viteMetadata?.importedCss ?? [])])
        const link = (attrs: Record<string, string | true>) => ({ tag: 'link', attrs: { ...attrs, crossorigin: true, fetchpriority: 'low' }, injectTo: 'head' as const })
        // The app's text font is otherwise found only after the stylesheet, so the first screen would swap fonts.
        const font = Object.values(bundle ?? {}).find((output) => /\/inter-latin-(?!ext)[\w-]+\.woff2$/.test(output.fileName))
        if (!font) throw new Error('Text font not found for preloading.')
        return [
          link({ rel: 'preload', as: 'font', type: 'font/woff2', href: `/${font.fileName}` }),
          ...[...graph].filter(pending).map((file) => link({ rel: 'modulepreload', href: `/${file}` })),
          ...[...new Set(styles)].filter(pending).map((file) => link({ rel: 'preload', as: 'style', href: `/${file}` })),
        ]
      },
    },
  }
}

export default defineConfig({
  plugins: [react(), localMarketDataApi(), preloadOverview()],
  // Vercel preview deployments offer the sample workspace; production builds never do.
  define: { 'import.meta.env.VITE_SAMPLE_WORKSPACE': JSON.stringify(process.env.VERCEL_ENV === 'preview' ? 'true' : '') },
  test: {
    exclude: [...configDefaults.exclude, 'docs/**'],
  },
  optimizeDeps: { entries: ['index.html'] },
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          // Exact package match: react-remove-scroll and other react-* helpers belong with the lazy views that use them.
          if (/\/node_modules\/(react|react-dom)\//.test(id)) return 'react-vendor'
          if (id.includes('node_modules/@e965/xlsx')) return 'xlsx-vendor'
        },
      },
    },
  },
})
