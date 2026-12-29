import { type ViteUserConfig, defineConfig } from 'vite-plus'
import { playwright } from 'vite-plus/test/browser-playwright'

type TestConfig = NonNullable<ViteUserConfig['test']>
type BrowserConfig = NonNullable<TestConfig['browser']>
type BrowserInstanceConfig = NonNullable<BrowserConfig['instances']>[number]

function getBrowserInstances(mode: string): BrowserInstanceConfig[] {
  if (mode !== 'test' && mode !== 'all-browsers') {
    throw new Error(`Unknown test mode "${mode}".`)
  }
  // Run test suite with all browsers in Playwright when running in "all-browsers"
  // mode, otherwise, only run in chromium.
  // FIXME: for now, run with only chromium as other browsers are flaky.
  const browsers: ('chromium' | 'firefox' | 'webkit')[] =
    mode === 'all-browsers' ? ['chromium'] : ['chromium']
  return browsers.map((browser) => ({ browser }))
}

export default defineConfig((configEnv) => {
  return {
    // Found only while a test loads, it would reload the page in the middle of the run.
    optimizeDeps: { include: ['vite-plus/test/browser'] },
    test: {
      api: 5174,
      browser: {
        enabled: true,
        screenshotFailures: false,
        provider: playwright(),
        headless: true,
        instances: getBrowserInstances(configEnv.mode),
      },
    },
  }
})
