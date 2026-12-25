/**
 * Makes images of a plot in all browsers, on a built page with the Content-Security-Policy of an
 * application: no inline styles or scripts, and no fonts from data: URLs.
 */
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { build } from 'vite'
import { chromium, firefox, webkit } from 'playwright'

const browserTypes = { chromium, firefox, webkit }
const browsers = process.env.IMAGE_BROWSERS?.split(',') ?? Object.keys(browserTypes)
/** Directory to write the images to, to look at them. */
const output = process.env.IMAGE_OUTPUT
const policy = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self'",
  "font-src 'self'",
  "img-src 'self' data: blob:",
  "connect-src 'self'",
].join('; ')
const contentTypes = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.ttf': 'font/ttf',
}

const directory = await mkdtemp(path.join(tmpdir(), 'plot-image-'))
await build({
  configFile: false,
  root: import.meta.dirname,
  logLevel: 'warn',
  build: {
    outDir: directory,
    emptyOutDir: true,
    assetsInlineLimit: 0,
    modulePreload: false,
    rolldownOptions: { input: path.join(import.meta.dirname, 'plot-image.html') },
  },
})

let currentPolicy = policy
const server = createServer((request, response) => void respond(request, response))
async function respond(request, response) {
  const file = path.join(directory, path.normalize(new URL(request.url, 'http://x').pathname))
  try {
    const body = await readFile(file)
    response.writeHead(200, {
      'Content-Type': contentTypes[path.extname(file)] ?? 'application/octet-stream',
      'Content-Security-Policy': currentPolicy,
    })
    response.end(body)
  } catch {
    response.writeHead(404).end()
  }
}
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
const address = `http://localhost:${server.address().port}/plot-image.html`

const count = (colors, matches) =>
  Object.entries(colors)
    .filter(([color]) => matches(...color.split(',').map(Number)))
    .reduce((sum, [, amount]) => sum + amount, 0)

async function save(name, image) {
  if (!output) return
  await mkdir(output, { recursive: true })
  await writeFile(path.join(output, name), Buffer.from(image.url.split(',')[1], 'base64'))
}

async function open(browser, contextOptions = {}) {
  const context = await browser.newContext({ colorScheme: 'dark', ...contextOptions })
  const page = await context.newPage()
  page.setDefaultTimeout(10_000)
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.goto(address)
  await page
    .locator('#chart [data-current-time-label]')
    .waitFor()
    .catch((error) => {
      throw new Error(`The page did not draw its plot: ${errors.join('; ')}`, { cause: error })
    })
  await page.evaluate(() => document.fonts.ready)
  return { context, page, errors }
}

async function check(name, browser) {
  const { context, page, errors } = await open(browser)
  const options = {
    title: 'Water level at a made-up location with a title that is too long for a single line',
    lines: ['Run: 1 January 2026 06:00', 'Time zone: UTC'],
    unit: 'm',
    width: 960,
    height: 700,
  }

  const plain = await page.evaluate((o) => globalThis.plotImage.png(o), options)
  await save(`${name}-plain.png`, plain)
  assert.equal(plain.type, 'image/png')
  assert.deepEqual([plain.width, plain.height], [1920, 1400])
  assert.ok(Object.keys(plain.colors).length > 50, 'the image has a drawing')
  const total = plain.width * plain.height
  assert.ok(count(plain.colors, (r, g, b) => r + g + b > 600) > total / 2, 'the image is light')
  assert.equal(
    count(plain.colors, (_r, _g, _b, a) => a < 255),
    0,
    'the image is opaque',
  )

  const embedded = await page.evaluate(
    (o) =>
      globalThis.plotImage.png({
        ...o,
        fonts: [{ family: 'Solid Blocks', source: globalThis.plotImage.fontUrl }],
      }),
    options,
  )
  await save(`${name}-font.png`, embedded)
  // Every character is a block in this font, so the texts have far more dark pixels.
  const dark = (image) => count(image.colors, (r, g, b) => r === g && g === b && r < 0x60)
  assert.ok(dark(embedded) > dark(plain) * 2, 'the embedded font is used')

  const sizes = await page.evaluate(async () => {
    const tiny = await globalThis.plotImage.png({
      width: 40,
      height: 30,
      scale: 1,
      legend: false,
      title: '',
    })
    const large = await globalThis.plotImage.png({ width: 3000, height: 2000, scale: 2 })
    return [tiny, large].map(({ width, height, colors }) => ({
      size: [width, height],
      colors: Object.keys(colors).length,
    }))
  })
  assert.deepEqual(
    sizes.map(({ size }) => size),
    [
      [40, 30],
      [6000, 4000],
    ],
  )
  assert.ok(sizes[0].colors > 1, 'the tiny image has a drawing')
  assert.ok(sizes[1].colors > 50, 'the large image has a drawing')
  const tooLarge = await page.evaluate(() =>
    globalThis.plotImage.png({ width: 1000, height: 1000, scale: 300 }).then(String, String),
  )
  assert.match(tooLarge, /cannot make a plot image of 300000 × 300000 pixels/)

  // The time axis ends on a midnight, so its last label is wide. The texts must be in the image, and
  // measured with the font that they are drawn in.
  const cutOff = await page.evaluate(async (o) => {
    const markup = await globalThis.plotImage.svg(o)
    const parsed = new DOMParser().parseFromString(markup, 'image/svg+xml').documentElement
    const node = document.importNode(parsed, true)
    document.body.append(node)
    const image = node.getBoundingClientRect()
    const outside = [...node.querySelectorAll('text')].filter((text) => {
      const box = text.getBoundingClientRect()
      // The plot itself has 12 pixels around it, and cuts off what is outside.
      return box.left < image.left + 11 || box.right > image.right - 11
    })
    const result = outside.map((text) => text.textContent)
    node.remove()
    return result
  }, options)
  assert.deepEqual(cutOff, [], 'no text is cut off')

  const violations = await page.evaluate(() => globalThis.plotImage.violations)
  assert.deepEqual(violations, [], 'the page policy is respected')
  assert.deepEqual(errors, [])
  await context.close()
}

/** Copies from a click, with the promise in the ClipboardItem. */
async function checkClipboard(name, browser) {
  // Only Chromium lets a test allow the clipboard; the others allow it within a click.
  const permissions = name === 'chromium' ? ['clipboard-write', 'clipboard-read'] : []
  const { context, page } = await open(browser, { permissions })
  await page.locator('#copy').click()
  await page.waitForFunction(() => document.body.dataset.copied)
  assert.equal(await page.evaluate(() => document.body.dataset.copied), 'yes')
  await context.close()
}

async function checkPolicies(browser) {
  // Without blob: the image is loaded from a data: URL, and without both it fails with a reason.
  currentPolicy = policy.replace(' blob:', '')
  const data = await open(browser)
  assert.equal(
    await data.page.evaluate(async () => (await globalThis.plotImage.png()).type),
    'image/png',
  )
  await data.context.close()
  currentPolicy = policy.replace(' data: blob:', '')
  const none = await open(browser)
  const reason = await none.page.evaluate(() => globalThis.plotImage.png().then(String, String))
  assert.match(reason, /Content-Security-Policy.*img-src/)
  await none.context.close()
  currentPolicy = policy
}

const failures = []
try {
  for (const name of browsers) {
    let browser
    try {
      browser = await browserTypes[name].launch()
      await check(name, browser)
      await checkClipboard(name, browser)
      await checkPolicies(browser)
      console.log(`PASS ${name}`)
    } catch (error) {
      failures.push(name)
      console.error(`FAIL ${name}:`, error)
    } finally {
      await browser?.close()
    }
  }
} finally {
  server.close()
  await rm(directory, { recursive: true, force: true })
}
if (failures.length) process.exitCode = 1
