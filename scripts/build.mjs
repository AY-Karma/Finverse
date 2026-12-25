// Runs the type check and the build side by side, plus the tests with --test. Fails if any of them does.
// Each one's output is printed in one piece when it ends, so a failure is easy to read.
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const run = (name, path, ...args) => new Promise((resolve) => {
  const start = Date.now(), output = []
  const child = spawn(process.execPath, [fileURLToPath(new URL(`../node_modules/${path}`, import.meta.url)), ...args], { stdio: ['ignore', 'pipe', 'pipe'] })
  for (const stream of [child.stdout, child.stderr]) stream.on('data', (chunk) => output.push(chunk))
  child.on('close', (code) => {
    process.stdout.write(`${Buffer.concat(output)}${code === 0 ? 'passed' : 'FAILED'}: ${name}, ${((Date.now() - start) / 1000).toFixed(1)} s\n`)
    resolve(code === 0)
  })
})
const results = await Promise.all([
  run('type check', 'typescript/bin/tsc', '-b'),
  run('build', 'vite/bin/vite.js', 'build'),
  ...(process.argv.includes('--test') ? [run('tests', 'vitest/vitest.mjs', 'run')] : []),
])
// The built pages, which the tests do not see: every inline script allowed by its hash, and the app stylesheet in the
// body, after the head, where the styles of a screen opened later still follow it.
const csp = readFileSync(new URL('../vercel.json', import.meta.url), 'utf8')
const wrong = results[1] ? ['index.html', 'app.html'].filter((page) => {
  const html = readFileSync(new URL(`../dist/${page}`, import.meta.url), 'utf8')
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((match) => `sha256-${createHash('sha256').update(match[1]).digest('base64')}`)
  const [head, body] = html.split('</head>')
  return !scripts.length || !scripts.every((hash) => csp.includes(hash)) || head.includes('rel="stylesheet"') || !body.includes('rel="stylesheet"') || !body.includes('<template id="overview-styles"><link')
}) : []
if (wrong.length) console.log(`FAILED: script hashes or stylesheet order in ${wrong.join(', ')}`)
process.exitCode = results.every(Boolean) && !wrong.length ? 0 : 1
