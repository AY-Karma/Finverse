import { createHash } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

describe('deployment security headers', () => {
  it('keeps Vercel and Netlify rules in sync', () => {
    const config = JSON.parse(readFileSync('vercel.json', 'utf8')) as {
      headers: { source: string; headers: { key: string; value: string }[] }[]
    }
    const vercel = config.headers.find((rule) => rule.source === '/(.*)')
    const netlify = readFileSync('public/_headers', 'utf8')
    expect(vercel).toBeDefined()
    for (const { key, value } of vercel?.headers ?? []) {
      expect(netlify).toContain(`  ${key}: ${value}`)
    }
    expect(vercel?.headers.map(({ key }) => key)).toEqual(expect.arrayContaining([
      'Content-Security-Policy',
      'X-Frame-Options',
      'Referrer-Policy',
      'X-Content-Type-Options',
      'Strict-Transport-Security',
    ]))
    const csp = vercel?.headers.find(({ key }) => key === 'Content-Security-Policy')?.value ?? ''
    const html = readFileSync('index.html', 'utf8')
    expect(html).toContain(`content="${csp.replace("frame-ancestors 'none'; ", '')}"`)
    expect(csp).toContain('img-src \'self\' data: https://cdn.jsdelivr.net https://eodhd.com;')
    expect(csp).toContain('connect-src \'self\' https://api.mfapi.in;')
    expect(csp).toContain("style-src 'self' 'unsafe-inline'; font-src 'self';")
    expect(csp).not.toContain("script-src 'self' 'unsafe-inline'")
  })

  it('allows only the theme and launch scripts inline, by their exact hashes', () => {
    const html = readFileSync('index.html', 'utf8')
    const inline = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((match) => match[1])
    expect(inline).toHaveLength(3)
    const hashes = inline.map((script) => `'sha256-${createHash('sha256').update(script).digest('base64')}'`).join(' ')
    const config = JSON.parse(readFileSync('vercel.json', 'utf8')) as { headers: { source: string; headers: { key: string; value: string }[] }[] }
    const csp = config.headers.find((rule) => rule.source === '/(.*)')?.headers.find(({ key }) => key === 'Content-Security-Policy')?.value ?? ''
    expect(csp).toContain(`script-src 'self' ${hashes};`)
  })

  it.each([
    ['dark', JSON.stringify({ mode: 'dark' }), 'dark', '#000000'],
    ['corrupt', '{', undefined, '#0d0d0c'],
  ])('starts the boot screen in the saved theme (%s settings)', (_label, saved, mode, themeColor) => {
    const script = /<script>([\s\S]*?)<\/script>/.exec(readFileSync('index.html', 'utf8'))![1]
    const meta = { content: '#0d0d0c' }
    const documentElement = { dataset: {} as Record<string, string> }
    const document = { documentElement, querySelector: () => meta }
    const localStorage = { getItem: () => saved }
    new Function('document', 'localStorage', 'addEventListener', script)(document, localStorage, () => {})
    expect(documentElement.dataset.mode).toBe(mode)
    expect(meta.content).toBe(themeColor)
  })

  it('reloads once, not in a loop, when the app file of a saved page is gone', () => {
    const script = /<script>([\s\S]*?)<\/script>/.exec(readFileSync('index.html', 'utf8'))![1]
    let failed = (_event: object) => {}
    const saved = new Map<string, string>()
    const sessionStorage = { getItem: (key: string) => saved.get(key) ?? null, setItem: (key: string, value: unknown) => { saved.set(key, String(value)) } }
    const location = { reloads: 0, reload() { this.reloads += 1 } }
    new Function('document', 'localStorage', 'sessionStorage', 'location', 'addEventListener', script)({ documentElement: { dataset: {} }, querySelector: () => null }, { getItem: () => null }, sessionStorage, location, (_type: string, listener: typeof failed) => { failed = listener })
    failed({ target: { tagName: 'IMG' } })
    expect(location.reloads).toBe(0)
    failed({ target: { tagName: 'SCRIPT', type: 'module' } })
    failed({ target: { tagName: 'SCRIPT', type: 'module' } })
    expect(location.reloads).toBe(1)
  })

  it('has an iOS launch image, at its exact size, for every one the page names', () => {
    const images = [...readFileSync('index.html', 'utf8').matchAll(/device-width: (\d+)px\) and \(device-height: (\d+)px\) and \(-webkit-device-pixel-ratio: (\d)\)[^>]*href="([^"]+)"/g)]
    expect(images.length).toBeGreaterThan(10)
    for (const [, width, height, ratio, href] of images) {
      // A PNG names its size in its header; iOS ignores an image of any other size.
      const png = readFileSync(`public${href}`)
      expect([href, png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([href, Number(width) * Number(ratio), Number(height) * Number(ratio)])
    }
  })

  it('stays within the Hobby plan limit of 12 serverless functions', () => {
    // Vercel deploys every api/ file as a function unless its name starts with "_"; shared helpers must use that prefix.
    const functions = readdirSync('api').filter((file) => file.endsWith('.ts') && !file.startsWith('_'))
    expect(functions.length).toBeLessThanOrEqual(12)
  })

  it('lets browsers keep content-hashed build files without revalidating', () => {
    const config = JSON.parse(readFileSync('vercel.json', 'utf8')) as {
      headers: { source: string; headers: { key: string; value: string }[] }[]
    }
    const immutable = 'public, max-age=31536000, immutable'
    expect(config.headers.find((rule) => rule.source === '/assets/(.*)')?.headers).toEqual([{ key: 'Cache-Control', value: immutable }])
    expect(readFileSync('public/_headers', 'utf8')).toContain(`/assets/*
  Cache-Control: ${immutable}`)
  })
})
