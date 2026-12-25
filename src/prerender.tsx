import { StrictMode } from 'react'
import { renderToString } from 'react-dom/server'
import App from './App'
import { StoreProvider } from './useStore'
import { LandingPage } from './landing/LandingPage'
import { accentStyles } from './theme'
import { loadView } from './viewModules'

/** Build time only (vite.config.ts): the two screens that are the same for everyone, so the page can hold them ready. */
export async function prerender(): Promise<{ landing: string; welcome: string }> {
  await loadView('overview')
  const shell = renderToString(<StoreProvider><App initialView="overview" /></StoreProvider>)
  const welcome = shell.replace('<div class="app-shell"', '<div data-launch="" aria-hidden="true" class="app-shell"')
  if (welcome === shell || !shell.includes('portfolio-welcome')) throw new Error('The welcome screen did not render.')
  return { landing: renderToString(<StrictMode><LandingPage /></StrictMode>), welcome: `<style>${accentStyles()}</style>${welcome}` }
}
