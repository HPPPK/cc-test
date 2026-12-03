// Run after `cd desktop && bun run build` with Node, not Bun's browser pipe.
// Uses the actual completed-strip JSX and built CSS without starting a model.
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { readFile, readdir, mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const desktop = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const require = createRequire(path.join(desktop, 'package.json'))
const React = require('react')
const { renderToStaticMarkup } = require('react-dom/server')
const ts = require('typescript')
const { chromium } = require('playwright')
const source = await readFile(path.join(desktop, 'src/pages/ActiveSession.tsx'), 'utf8')
const ast = ts.createSourceFile('ActiveSession.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
const functionText = name => ast.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === name).getText(ast)
const compile = text => ts.transpileModule(text, { compilerOptions: { jsx: ts.JsxEmit.React, target: ts.ScriptTarget.ES2022 } }).outputText
const humanize = new Function(`${compile(functionText('humanizeWorkflowValue'))}; return humanizeWorkflowValue`)()
const CompletedStrip = new Function('React', 'useState', 'humanizeWorkflowValue', 'resolveWorkflowPhaseSummary',
  `${compile(functionText('CompletedWorkflowStrip'))}; return CompletedWorkflowStrip`)(React, React.useState, humanize, () => 'Completed')

// Render the actual report/timeline trigger JSX, including icon and text sizing.
async function trigger(file, functionName, bindings) {
  const text = await readFile(path.join(desktop, file), 'utf8')
  const tree = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
  const declaration = tree.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === functionName)
  const lastReturn = declaration.body.statements.filter(ts.isReturnStatement).at(-1)
  let button
  const visit = node => {
    if (button) return
    if (ts.isJsxElement(node) && node.openingElement.tagName.getText(tree) === 'button') button = node
    else ts.forEachChild(node, visit)
  }
  visit(lastReturn)
  if (functionName === 'WorkflowTimeline') {
    const match = text.match(/const buttonClass = ('[^\n]+')/)
    bindings.buttonClass = new Function(`return ${match[1]}`)()
  }
  return new Function('React', ...Object.keys(bindings), compile(`return (${button.getText(tree)})`))(React, ...Object.values(bindings))
}

const css = (await Promise.all((await readdir(path.join(desktop, 'dist/assets'))).filter(name => name.endsWith('.css'))
  .map(name => readFile(path.join(desktop, 'dist/assets', name), 'utf8')))).join('\n')
const output = path.resolve(desktop, '../artifacts/workflow-strip-layout')
await mkdir(output, { recursive: true })
const bundledBrowser = path.join(desktop, 'src-tauri/binaries/browser-runtime/playwright')
let executablePath = process.env.AGENT_BROWSER_EXECUTABLE_PATH
if (!executablePath && process.platform === 'win32') {
  const version = (await readdir(bundledBrowser)).find(name => /^chromium-\d+$/.test(name))
  executablePath = path.join(bundledBrowser, version, 'chrome-win64/chrome.exe')
}
const browser = await chromium.launch({ headless: true, ...(executablePath ? { executablePath } : {}) })
const results = []
try {
  const page = await browser.newPage()
  await page.route('**/*', route => route.abort())
  await page.route('https://workflow-strip.test/fonts/*', async route => route.fulfill({
    contentType: 'font/woff2', body: await readFile(path.join(desktop, 'public/fonts', path.basename(new URL(route.request().url()).pathname))),
  }))
  for (const long of [false, true]) {
    const templateId = long ? `超长工作流名称-${'product-development-review-'.repeat(12)}` : 'efficient-constrained-dev-debug-workflow-v5'
    const report = await trigger('src/components/workflow/WorkflowReportLink.tsx', 'WorkflowReportLink', {
      compact: true, pointer: { label: long ? '超长最终报告名称'.repeat(30) : 'Final workflow report' }, openReport() {}, displayRef: '',
    })
    const timeline = await trigger('src/components/workflow/WorkflowTimeline.tsx', 'WorkflowTimeline', { setOpen() {} })
    const markup = renderToStaticMarkup(React.createElement('div', { id: 'outer', className: 'flex w-full max-w-[960px] flex-row flex-wrap items-center gap-2' },
      React.createElement(CompletedStrip, { workflow: { templateId, artifactHistory: [{ artifactId: 'a', label: 'Artifact' }] }, reportState: long ? '报告生成状态'.repeat(30) : null,
        onStartFollowUp() {}, activeRun: { templateId, status: long ? 'active' : 'completed' } }), report, timeline))
    for (const zoom of [1, 1.25, 1.5]) for (const width of [320, 420, 560, 700, 860, 960, 1280]) {
      await page.setViewportSize({ width, height: 600 })
      await page.setContent(`<base href="https://workflow-strip.test/"><style>${css}</style><body>${markup}</body>`, { waitUntil: 'domcontentloaded' })
      await page.evaluate(async zoom => {
        document.documentElement.style.zoom = String(zoom)
        await document.fonts.ready
      }, zoom)
      assert.equal(await page.evaluate(() => document.fonts.check('16px "Material Symbols Outlined"')), true)
      const measured = await page.evaluate(() => {
        const outer = document.querySelector('#outer'), bounds = outer.getBoundingClientRect()
        const buttons = [...outer.querySelectorAll('button')].map(button => {
          const r = button.getBoundingClientRect()
          return { name: button.textContent.trim(), x: r.x, y: r.y, right: r.right, bottom: r.bottom, width: r.width, height: r.height }
        })
        const overlaps = buttons.flatMap((a, index) => buttons.slice(index + 1).filter(b => a.x < b.right - 0.5 && a.right > b.x + 0.5 && a.y < b.bottom - 0.5 && a.bottom > b.y + 0.5).map(b => [a.name, b.name]))
        return { buttons, overlaps, overflow: outer.scrollWidth > outer.clientWidth + 1,
          outside: buttons.filter(b => b.width < 1 || b.height < 1 || b.x < bounds.x - 1 || b.right > bounds.right + 1) }
      })
      results.push({ long, width, zoom, ...measured })
      await writeFile(path.join(output, 'bounds.json'), JSON.stringify(results, null, 2))
      assert.deepEqual(measured.overlaps, [], `Buttons overlap: long=${long}, width=${width}`)
      assert.deepEqual(measured.outside, [], `Buttons outside bar: long=${long}, width=${width}`)
      assert.equal(measured.overflow, false, `Bar overflow: long=${long}, width=${width}`)
      if (zoom === 1 && [420, 960].includes(width)) await page.screenshot({ path: path.join(output, `${long ? 'long' : 'normal'}-${width}.png`), fullPage: true })
    }
  }
  console.log(`Passed ${results.length} browser layouts: no overlapping or clipped buttons (${output})`)
} finally { await browser.close() }
