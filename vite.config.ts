import { availableParallelism } from 'node:os'
import { createHash } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import postcss, { type AtRule } from 'postcss'
import { build } from 'vite'
import { configDefaults, defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'
import type { Plugin } from 'vite'
import { handleHistoryRequest } from './api/history'
import { handleQuoteRequest } from './api/quotes'
import { handleNewsRequest } from './api/news'
import { handleNseListingsRequest } from './api/nseListings'
import { handleMarketCapRequest } from './api/marketCap'
import { handleEconomicCalendarRequest } from './api/economicCalendar'
import { handleMarketMoodRequest } from './api/marketMood'
import { handleWeekPositioningRequest } from './api/weekPositioning'
import { handleHealthReferenceRequest } from './api/healthReference'
import { handleSchemeNavsRequest } from './api/schemeNavs'

function localMarketDataApi(): Plugin {
  const handlers = new Map([
    ['/api/quotes', handleQuoteRequest],
    ['/api/history', handleHistoryRequest],
    ['/api/news', handleNewsRequest],
    ['/api/nseListings', handleNseListingsRequest],
    ['/api/marketCap', handleMarketCapRequest],
    ['/api/economicCalendar', handleEconomicCalendarRequest],
    ['/api/marketMood', handleMarketMoodRequest],
    ['/api/weekPositioning', handleWeekPositioningRequest],
    ['/api/healthReference', handleHealthReferenceRequest],
    ['/api/schemeNavs', handleSchemeNavsRequest],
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
        // The font is not preloaded: that holds back the first paint until it arrives, and the built screens' styles ask for it anyway.
        return [
          ...[...graph].filter(pending).map((file) => link({ rel: 'modulepreload', href: `/${file}` })),
          ...[...new Set(styles)].filter(pending).map((file) => link({ rel: 'preload', as: 'style', href: `/${file}` })),
        ]
      },
    },
  }
}

/** The first words of index.html's two launch scripts: one follows the built screens, the other the stylesheet. */
const SCREEN_SCRIPT = '<script>(function(){try{var d=document,'
const SAVED_SCRIPT = '<script>(function(){try{var e=document.documentElement,'

/** Files the installed app does not need: the landing page and import artwork load when shown. */
const NOT_SAVED = /\/LandingPage-|\.(webp|png|ico)$/

/** The rules of a stylesheet that a screen's HTML can use, so the screen paints without waiting for the whole file. */
function usedStyles(css: string, html: string): string {
  const used = new Set([...html.matchAll(/class="([^"]*)"/g)].flatMap((match) => match[1].split(/\s+/)))
  const sheet = postcss.parse(css)
  sheet.walkRules((rule) => {
    if (rule.parent?.type === 'atrule' && /keyframes$/.test((rule.parent as AtRule).name)) return
    // Class names inside :is(), :not() and attribute lists make a rule look needed too often, never too rarely.
    const keep = rule.selectors.filter((selector) => /:(is|not|where|has)\(/.test(selector)
      ? [...selector.matchAll(/\.([\w-]+)/g)].some(([, name]) => used.has(name)) || !selector.includes('.')
      : [...selector.matchAll(/\.([\w-]+)/g)].every(([, name]) => used.has(name)))
    if (keep.length) rule.selectors = keep
    else rule.remove()
  })
  sheet.walkAtRules('font-face', (rule) => { if (rule.toString().includes('latin-ext')) rule.remove() })
  const text = sheet.toString()
  sheet.walkAtRules(/keyframes$/, (rule) => { if (text.split(rule.params).length < 3) rule.remove() })
  for (let empty = true; empty;) {
    empty = false
    sheet.walkAtRules(/^(media|supports|container)$/, (rule) => { if (!rule.nodes?.length) { rule.remove(); empty = true } })
  }
  return sheet.toString()
}

/** Renders the landing and welcome screens to HTML with the app's own code. */
async function prerenderScreens(): Promise<{ landing: string; welcome: string }> {
  const outDir = mkdtempSync(join(process.cwd(), 'node_modules/.finverse-prerender-'))
  const outside = { window: globalThis.window, localStorage: Object.getOwnPropertyDescriptor(globalThis, 'localStorage') }
  try {
    await build({
      configFile: false, logLevel: 'error', plugins: [react()], define: { 'import.meta.env.VITE_SAMPLE_WORKSPACE': '""' },
      build: { ssr: 'src/prerender.tsx', outDir, emptyOutDir: true, copyPublicDir: false, rollupOptions: { output: { entryFileNames: 'prerender.mjs' } } },
    })
    // A visitor with nothing saved, on a phone-sized screen.
    const storage = { length: 0, key: () => null, getItem: () => null, setItem() {}, removeItem() {}, clear() {} }
    Object.defineProperty(globalThis, 'localStorage', { value: storage, configurable: true })
    Object.assign(globalThis, { window: { location: { pathname: '/app', search: '', hash: '' }, localStorage: storage } })
    const { prerender } = await import(pathToFileURL(join(outDir, 'prerender.mjs')).href) as { prerender: () => Promise<{ landing: string; welcome: string }> }
    return await prerender()
  } finally {
    Object.assign(globalThis, { window: outside.window })
    if (outside.localStorage) Object.defineProperty(globalThis, 'localStorage', outside.localStorage)
    else delete (globalThis as { localStorage?: Storage }).localStorage
    rmSync(outDir, { recursive: true, force: true })
  }
}

/**
 * Finishes the page for a fast launch and splits it in two: index.html for the landing page and app.html for the app
 * (vercel.json and public/_redirects route to them). Either one can open any address; they differ in what they hold
 * ready. Both name a hashed list of the release's files, which public/sw.js saves in full before it switches to that
 * release. The stylesheet moves below the boot screen, which then paints with the HTML; scripts still wait for it.
 */
function launchPage(): Plugin {
  return {
    name: 'finverse-launch-page',
    apply: 'build',
    // The app's stylesheet sits in the body, so the boot screen paints without it. Screens add theirs when they load and
    // must still win over it, so they go after it in the body, where Vite would put them in the head.
    transform(code, id) {
      if (!id.includes('vite/preload-helper')) return
      const moved = code.replace('document.head.appendChild(link)', 'document.body.appendChild(link)')
      if (moved === code) this.error('Vite no longer adds stylesheets to the head this way; check that screen styles still follow the app stylesheet.')
      return { code: moved, map: null }
    },
    enforce: 'post',
    async generateBundle(_options, bundle) {
      const page = bundle['index.html']
      if (page?.type !== 'asset') throw new Error('The app page was not built.')
      const files = Object.keys(bundle).map((file) => `/${file}`).filter((file) => file.startsWith('/assets/') && !NOT_SAVED.test(file)).sort()
      const source = JSON.stringify(files)
      const list = `assets/release-${createHash('sha256').update(source).digest('hex').slice(0, 10)}.json`
      this.emitFile({ type: 'asset', fileName: list, source })
      const { landing, welcome } = await prerenderScreens()
      const missing = [...landing.matchAll(/\/(assets\/[\w.-]+)/g)].find(([, file]) => !bundle[file])
      if (missing) throw new Error(`The landing page names a file this build does not have: ${missing[1]}`)
      const landingChunk = Object.values(bundle).find((output) => output.type === 'chunk' && output.facadeModuleId?.endsWith('/LandingPage.tsx'))
      if (landingChunk?.type !== 'chunk') throw new Error('Landing page chunk not found.')

      const styles: string[] = []
      const html = String(page.source).replace(/\s*<link rel="stylesheet"[^>]*>/g, (tag) => { styles.push(tag.trim()); return '' })
      if (!styles.length || !html.includes(SCREEN_SCRIPT) || !html.includes(SAVED_SCRIPT)) throw new Error('App stylesheet or launch script not found for the launch page.')
      const sheetOf = (file: string) => { const asset = bundle[file]; if (asset?.type !== 'asset') throw new Error(`${file} was not built.`); return String(asset.source) }
      const entrySheets = styles.map((tag) => /href="\/([^"]+)"/.exec(tag)![1])
      const cssOf = (module: string) => [...(Object.values(bundle).flatMap((output) => output.type === 'chunk' && output.facadeModuleId?.endsWith(module) ? [output] : [])[0]?.viteMetadata?.importedCss ?? [])]
      // Same order as the page loads them, so the same rule wins.
      const screen = (id: string, content: string, sheets: string[]) =>
        `<template id="${id}"><style>${usedStyles([...entrySheets, ...sheets].map(sheetOf).join('\n'), content)}</style>${content}</template>`
      // Overview's own stylesheets, in the order the app loads them. The saved launch screen waits for them. Their
      // addresses are written differently so that the app still adds and waits for its own, in its usual order.
      const overviewStyles: string[] = []
      const collect = (file: string) => {
        const chunk = bundle[file]
        if (chunk?.type !== 'chunk' || chunk.isEntry || seen.has(file)) return
        seen.add(file)
        chunk.imports.forEach(collect)
        overviewStyles.push(...(chunk.viteMetadata?.importedCss ?? []))
      }
      const seen = new Set<string>()
      Object.values(bundle).forEach((output) => { if (output.type === 'chunk' && output.facadeModuleId?.endsWith('/Overview.tsx')) collect(output.fileName) })
      if (!overviewStyles.length) throw new Error('Overview stylesheets not found for the launch screen.')
      const font = Object.keys(bundle).find((file) => /\/inter-latin-(?!ext)[\w-]+\.woff2$/.test(file))
      if (!font) throw new Error('The font of the first screen was not found.')
      // The saved launch screen's font: asked for with it when it is on the device, so the screen is laid out once.
      const savedFonts = `<template id="saved-fonts"><link rel="preload" as="font" type="font/woff2" crossorigin href="/${font}"></template>`
      const savedStyles = `${savedFonts}<template id="overview-styles">${overviewStyles.map((file) => `<link rel="stylesheet" crossorigin href="/./${file}">`).join('')}</template>`
      const finish = (from: string, sheets: string[], head: string[], template: string) => from
        .replace('</head>', () => `  ${[...head, ...sheets.map((tag) => tag.replace('rel="stylesheet"', 'rel="preload" as="style"'))].join('\n    ')}\n  </head>`)
        .replace(SCREEN_SCRIPT, () => `${savedStyles}${template}\n    ${SCREEN_SCRIPT}`)
        .replace(SAVED_SCRIPT, () => `${sheets.join('\n    ')}\n    ${SAVED_SCRIPT}`)

      // The saved launch screen shows once the styles are there, so they are asked for before the code.
      const stylesFirst = (from: string) => {
        const sheets: string[] = []
        const rest = from.replace(/\s*<link rel="preload"[^>]*as="style"[^>]*>/g, (tag) => { sheets.push(tag.trim().replace(' fetchpriority="low"', '')); return '' })
        if (!sheets.length || !rest.includes('<script type="module"')) throw new Error('Stylesheets or app script not found for the launch page.')
        return rest.replace('<script type="module"', () => `${sheets.join('\n    ')}\n    <script type="module"`)
      }
      const overviewSheets = Object.values(bundle).flatMap((output) => output.type === 'asset' && /PortfolioWelcome|Overview|overviewNotif/.test(output.fileName) && output.fileName.endsWith('.css') ? [output.fileName] : [])
      this.emitFile({ type: 'asset', fileName: 'app.html', source: stylesFirst(finish(html, styles, [`<meta name="finverse-release" content="/${list}" />`], screen('welcome', welcome, overviewSheets))) })
      const landingSheets = cssOf('/LandingPage.tsx')
      // The landing page needs its own code first, not Overview's. Someone who has seen it opens the app at the same
      // address, so the launch script adds Overview's links back for them.
      const appLinks: string[] = []
      const landingHtml = html.replace(/\s*<link rel="(?:modulepreload|preload)" [^>]*fetchpriority="low">/g, (tag) => { appLinks.push(tag.trim()); return '' })
      if (!appLinks.length) throw new Error('Overview preloads not found for the launch page.')
      page.source = finish(landingHtml, [...styles, ...landingSheets.map((file) => `<link rel="stylesheet" crossorigin href="/${file}">`)],
        [`<link rel="modulepreload" crossorigin href="/${landingChunk.fileName}">`], `<template id="app-links">${appLinks.join('')}</template>${screen('landing', landing, landingSheets)}`)
    },
  }
}

export default defineConfig({
  plugins: [react(), localMarketDataApi(), preloadOverview(), launchPage()],
  // Vercel preview deployments offer the sample workspace; production builds never do.
  define: { 'import.meta.env.VITE_SAMPLE_WORKSPACE': JSON.stringify(process.env.VERCEL_ENV === 'preview' ? 'true' : '') },
  test: {
    // Agents keep whole copies of the repository in .claude/worktrees; their tests are not this checkout's.
    exclude: [...configDefaults.exclude, 'docs/**', '**/.claude/**'],
    // Every file still gets its own globals and modules, without a new process and browser set-up for each one.
    // That holds only with two workers or more: Vitest gives a single one every file at once, sharing both, and small
    // machines default to one.
    pool: 'vmThreads',
    vmMemoryLimit: '1GB',
    ...(availableParallelism() < 4 && { maxWorkers: 2 }),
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
