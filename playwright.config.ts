import { defineConfig } from '@playwright/test';

import { normalizeSiteTargets } from './scripts/lib/site-targets.mjs';

// Ports der lokalen Testserver. Standard 4321/4322 (CI und Einzelarbeitsbaum); mit
// OSTRECHT_PORTAL_PORT und OSTRECHT_LAW_PORT laufen mehrere Arbeitsbäume parallel, ohne
// den Server eines fremden Builds wiederzuverwenden.
const portalPort = process.env.OSTRECHT_PORTAL_PORT ?? '4321';
const lawPort = process.env.OSTRECHT_LAW_PORT ?? '4322';
const baseURL = `http://127.0.0.1:${portalPort}`;
const lawURL = `http://127.0.0.1:${lawPort}`;
const selectedSiteTargets = normalizeSiteTargets(process.env.SITE_TARGETS);
const webServer = [];

if (selectedSiteTargets.includes('portal')) {
  webServer.push({
    command: `node scripts/serve-site.mjs apps/portal/dist/client ${portalPort}`,
    url: baseURL,
    reuseExistingServer: false,
    timeout: 30_000,
  });
}
if (selectedSiteTargets.includes('law')) {
  // OstRecht liest Normen zur Laufzeit aus D1: der gebaute Worker läuft lokal mit
  // einer aus content/ projizierten Miniflare-D1 (scripts/serve-law-worker.mjs).
  webServer.push({
    command: `node scripts/serve-law-worker.mjs --port ${lawPort}`,
    url: `${lawURL}/hilfe/`,
    reuseExistingServer: false,
    timeout: 600_000,
  });
}

export default defineConfig({
  testDir: './tests',
  testMatch: '**/*.spec.ts',
  timeout: 60_000,
  fullyParallel: false,
  forbidOnly: Boolean(process.env.CI),
  reporter: process.env.CI
    ? [['github'], ['html', { open: 'never', outputFolder: 'playwright-report' }]]
    : 'list',
  expect: { timeout: 10_000 },
  use: {
    baseURL,
    browserName: 'chromium',
    colorScheme: 'light',
    locale: 'de-DE',
    timezoneId: 'Europe/Berlin',
    trace: 'retain-on-failure',
  },
  projects: [
    { name: 'desktop-wide', testMatch: '**/accessibility.spec.ts', use: { viewport: { width: 1440, height: 1000 } } },
    { name: 'mobile-390', testMatch: '**/accessibility.spec.ts', use: { viewport: { width: 390, height: 844 } } },
    { name: 'chromium', testIgnore: '**/accessibility.spec.ts' },
    ...(['firefox', 'webkit'] as const).map((browserName) => ({
      name: browserName,
      use: { browserName },
      grep: /@kompatibilitaet/u,
    })),
  ],
  webServer,
});
