import { expect, test } from '@playwright/test';
import { prepareFunctionalPage } from '../helpers/browser.ts';

test.describe('Reflow bei 200 Prozent Zoom', () => {
  test.use({ viewport: { width: 320, height: 360 }, deviceScaleFactor: 2, reducedMotion: 'reduce' });

  test('Kreisreform bleibt ohne Karte nutzbar: Tabellenfilter und Gemeindesuche ohne Kartenstart', { tag: '@suche' }, async ({ page }) => {
    await prepareFunctionalPage(page);
    const requests: string[] = [];
    await page.route(/\/kreisreform\/(?:manifest\.json|[^/]+\.geojson)$/u, route => {
      requests.push(route.request().url());
      return route.fulfill({ status: 503 });
    });
    await page.goto('/kreisreform/');
    await page.evaluate(() => document.fonts.ready);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await expect(page.locator('.section-hero')).toBeVisible();
    await expect(page.locator('[data-map-load]')).toBeVisible();
    await expect(page.locator('[data-kreisreform-map]')).toBeHidden();
    await page.locator('#kreisreform-table-query').fill('Berlin');
    await expect(page.locator('[data-kreisreform-table-status]')).toContainText('gefunden');

    const input = page.getByRole('search', { name: 'Gebiet suchen' }).getByRole('searchbox');
    await expect(input).toBeVisible();
    await input.fill('Abtsbessingen');
    await expect(page.locator('[data-kreisreform-search-result]')).toHaveCount(1, { timeout: 15_000 });
    await page.locator('[data-kreisreform-search-result]').click();
    await expect(page.locator('[data-kreisreform-search-detail]')).toBeVisible();
    await expect(page.locator('[data-kreisreform-map]')).toBeHidden();

    const first = await page.locator('[data-map-district] option').nth(1).innerText();
    await input.fill(first);
    const result = page.locator('[data-kreisreform-search-result]').first();
    await expect(result).toBeVisible();
    expect(requests).toEqual([]);
    await page.locator('[data-map-load]').click();
    await expect(page.locator('[data-map-status]')).toContainText('nicht geladen');
    expect(requests.length).toBeGreaterThan(0);
    await result.click();
    await expect(page.locator('[data-kreisreform-search-detail]')).toContainText(first);
  });
});

test('Kreistabelle behält ihre erste Seite, bis Filter und Blätterung bereit sind', async ({ page }) => {
  await prepareFunctionalPage(page);
  let releaseData!: () => void;
  const pending = new Promise<void>((resolve) => { releaseData = resolve; });
  let intercepted = false;
  await page.route('**/data/kreisreform/gebiete.json', async (route) => {
    intercepted = true;
    await pending;
    await route.continue();
  });
  const next = page.locator('[data-pagination="kreise"] [data-page-action="next"]');
  try {
    await page.goto('/kreisreform/', { waitUntil: 'domcontentloaded' });
    await expect.poll(() => intercepted).toBe(true);
    await expect(next).toBeDisabled();
    const rows = page.locator('[data-kreisreform-table-body] tr');
    const first = await rows.first().innerText();
    const query = page.locator('[data-kreisreform-table-query]');
    await query.fill('zzzz');
    await expect(rows.first()).toHaveText(first.replace(/\s+/gu, ' '), { useInnerText: true });
    await query.clear();
  } finally {
    releaseData();
  }
  await next.click();
  await expect(page.locator('[data-pagination="kreise"] [data-pagination-page]')).toHaveText(/Seite 2 von /u);
});

test('Karteninformation führt vom Bezirk zum Kreis, zurück und zur Grundansicht', async ({ page }) => {
  const requests: string[] = [];
  page.on('request', (request) => requests.push(request.url()));
  await page.route('https://*.tile.openstreetmap.org/**', (route) => route.abort());
  await page.route('https://www.googletagmanager.com/**', (route) => route.abort());
  await page.route('https://*.google-analytics.com/**', (route) => route.abort());

  await page.goto('/kreisreform/');
  await expect(page.locator('[data-map-load]')).toBeVisible();
  expect(requests.some((url) => url.includes('tile.openstreetmap.org'))).toBe(false);
  expect(requests.some((url) => /googletagmanager|google-analytics/u.test(url))).toBe(false);

  await page.locator('[data-analytics-consent-reject]').click();
  await page.reload();
  expect(requests.some((url) => /googletagmanager|google-analytics/u.test(url))).toBe(false);
  expect(requests.some((url) => url.includes('tile.openstreetmap.org'))).toBe(false);
  await page.locator('[data-map-load]').click();
  await expect(page.locator('[data-kreisreform-map]')).toBeVisible();
  await expect.poll(() => requests.some((url) => url.includes('tile.openstreetmap.org'))).toBe(true);
  await expect(page.locator('[data-layer-toggle="neueKreise"]')).toBeEnabled();
  const select = page.locator('[data-map-district]');
  await expect(select).toBeEnabled();
  const panel = page.locator('[data-detail-panel]');
  const [firstDistrict, district] = await select.locator('option:enabled').allTextContents();
  await select.focus();
  for (const [key, name] of [['ArrowDown', firstDistrict], ['ArrowDown', district], ['ArrowUp', firstDistrict], ['ArrowDown', district]]) {
    // macOS öffnet mit den Pfeiltasten das native Menü. Die Buchstabensuche
    // wechselt direkt im geschlossenen Feld, Tab beendet das Suchpräfix.
    if (process.platform === 'darwin') {
      await page.keyboard.press('Tab');
      await page.keyboard.press('Shift+Tab');
      await page.keyboard.type(name);
    } else {
      await page.keyboard.press(key);
    }
    await expect(select).toBeFocused();
    await expect(select).toHaveValue(name);
    await expect(panel.locator('h3')).toHaveText(name);
  }
  await panel.locator('summary').press('Enter');
  const entries = panel.locator('li');
  await expect(panel.locator('summary')).toContainText(String(await entries.count()));
  const first = entries.getByRole('button').first();
  const county = await first.innerText();
  await page.locator('[data-layer-toggle="neueKreise"]').uncheck();
  await first.press('Enter');
  await expect(page.locator('[data-layer-toggle="neueKreise"]')).toBeChecked();
  await expect(panel.locator('h3')).toBeFocused();
  expect(county).toContain(await panel.locator('h3').innerText());
  const jump = panel.getByRole('link', { name: 'Zur Kartenansicht' });
  await expect(jump).toBeHidden();
  await page.setViewportSize({ width: 390, height: 844 });
  await jump.press('Enter');
  const canvas = page.locator('[data-map-canvas]');
  await expect(canvas).toBeFocused();
  await expect(canvas).toBeInViewport();
  await expect(select).toHaveValue(district);
  expect(county).toContain(await panel.locator('h3').innerText());
  await panel.getByRole('button', { name: /Zurück zum Bezirk/u }).press('Enter');
  await expect(panel.locator('h3')).toBeFocused();
  await expect(panel.locator('h3')).toHaveText(district);
  await expect(first).toBeVisible();
  await page.locator('[data-map-reset]').click();
  await expect(select).toHaveValue('');
  await expect(panel.locator('details')).toHaveCount(0);
});
