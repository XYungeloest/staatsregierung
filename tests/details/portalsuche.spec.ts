import { expect, test, type Locator, type Page } from '@playwright/test';
import { loadAllVerkuendungen } from '../../packages/shared/src/lib/norms/publications.ts';
import { loadTopics } from '../../packages/shared/src/lib/portal/norm-portal-content.ts';
import { siteUrls } from '../../packages/shared/src/config/site-routing.ts';
import { prepareFunctionalPage } from '../helpers/browser.ts';

async function withLawIndex(page: Page, handler: (route: import('@playwright/test').Route) => unknown): Promise<() => number> {
  let calls = 0;
  await page.route('**/search-index-recht.json', (route) => {
    calls += 1;
    return handler(route);
  });
  return () => calls;
}

/** Auch eine verdeckte Überschrift liegt im Viewport. Die erste Zeile muss frei bleiben. */
async function expectSearchHeading(heading: Locator) {
  await expect(heading).toBeInViewport();
  await expect.poll(() => heading.evaluate((element) => {
    const box = element.getBoundingClientRect();
    return element.contains(document.elementFromPoint(box.left + 5, box.top + 5));
  })).toBe(true);
}

test('Portalsuche bewahrt den fokussierten Abschnitt beim Nachladen des Rechtsindex', { tag: '@suche' }, async ({ page }) => {
  await prepareFunctionalPage(page);
  let release!: () => void;
  const delayed = new Promise<void>((resolve) => { release = resolve; });
  const calls = await withLawIndex(page, async (route) => {
    await delayed;
    await route.continue();
  });
  await page.goto('/suche/');
  await expect(page.locator('[data-portal-search-status]')).toContainText('Geben Sie einen Begriff ein');
  const query = page.locator('[data-portal-search-query]');
  await page.setViewportSize({ width: 390, height: 844 });
  const toggle = page.locator('.search-options');
  const actions = page.locator('[data-portal-search-form] .filter-bar__actions button');
  for (const expanded of [false, true]) {
    if (expanded) await toggle.press('Enter');
    const order = [query, toggle, ...(expanded ? [page.locator('#portal-search-area'), page.locator('#portal-search-sort')] : []),
      actions.first(), actions.last()];
    await query.focus();
    let top = (await query.boundingBox())!.y;
    for (const field of order.slice(1)) {
      await page.keyboard.press('Tab');
      await expect(field).toBeFocused();
      const box = await field.boundingBox();
      expect(box!.y, 'Der Fokus springt nicht zu einer vorherigen Zeile zurück').toBeGreaterThanOrEqual(top);
      top = box!.y;
    }
    for (const field of order.slice(0, -1).reverse()) {
      await page.keyboard.press('Shift+Tab');
      await expect(field).toBeFocused();
    }
  }
  await toggle.press('Enter');
  await expect(toggle).toBeFocused();
  await query.fill('Ich habe den Bus verpasst');
  const first = page.locator('[aria-labelledby="search-group-portal"] h3 a').first();
  try {
    await expect(first).toHaveAttribute('href', '/themen/oepnv-und-mobilitaet/#fahrgastrechte');
    await expect(page.locator('[aria-labelledby="search-group-portal"] .search-hit__context').first()).toContainText('Verspätung');
    await first.focus();
  } finally {
    release();
  }
  await expect(page.locator('[data-portal-search-root]')).toHaveAttribute('data-law-status', 'loaded');
  await expect(first).toBeFocused();
  await expect(first).toHaveAttribute('href', '/themen/oepnv-und-mobilitaet/#fahrgastrechte');
  expect(calls()).toEqual(1);
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/#fahrgastrechte$/u);
  const rights = page.locator('#fahrgastrechte');
  await expectSearchHeading(rights.locator('h2'));
  const content = (await rights.textContent())!;
  expect(content).toContain('Ersatzbeförderung');
  expect(content.indexOf('Ersatzbeförderung')).toBeLessThan(content.indexOf('Fahrradmitnahme'));
  await page.goBack();
  await expect(page.locator('[data-portal-search-query]')).toHaveValue('Ich habe den Bus verpasst');
  await expect(first).toHaveAttribute('href', '/themen/oepnv-und-mobilitaet/#fahrgastrechte');
});

test('Portalsuche: ein Ausfall des Rechtsindex hält die Seite bedienbar', { tag: '@suche' }, async ({ page }) => {
  await prepareFunctionalPage(page);
  const calls = await withLawIndex(page, (route) => route.fulfill({ status: 500, contentType: 'application/json', body: '{}' }));
  await page.goto('/suche/?' + new URLSearchParams({ q: 'Zu welchem Bezirk gehöre ich?' }));

  const lawGroup = page.locator('[data-portal-search-law-status="error"]');
  await expect(lawGroup).toBeVisible();
  await expect(lawGroup).toContainText('konnte nicht geladen werden');
  // Portaltreffer bleiben vollständig, der Fehlerkasten der Seite gilt nur dem Portalindex.
  await expect(page.locator('[data-portal-search-groups] .search-hit')).not.toHaveCount(0);
  await expect(page.locator('[data-portal-search-error]')).toBeHidden();
  await expect(page.locator('[data-portal-search-root]')).toHaveAttribute('data-law-status', 'error');
  const first = page.locator('[aria-labelledby="search-group-portal"] h3 a').first();
  await expect(first).toHaveAttribute('href', '/kreisreform/#bezirk-suche');
  await page.locator('[data-portal-search-area]').selectOption('portal:freestate');
  await expect(first).toHaveAttribute('href', '/kreisreform/#bezirk-suche');
  await expect(page.locator('#search-group-law')).toHaveCount(0);
  await page.locator('[data-portal-search-area]').selectOption('');
  expect(calls()).toBe(1);
  await page.locator('[data-portal-search-query]').fill('Haushalt');
  await expect(page.locator('[data-portal-search-status]')).toContainText('Haushalt', { timeout: 5_000 });
  expect(calls()).toBe(1);

  // Auch das Aus- und Einschalten des Bereichs wiederholt die Anfrage nicht.
  await page.locator('[data-portal-search-area]').selectOption('portal');
  await expect(page.locator('[data-portal-search-law-status]')).toHaveCount(0);
  await page.locator('[data-portal-search-area]').selectOption('');
  await expect(page.locator('[data-portal-search-law-status="error"]')).toBeVisible();
  expect(calls()).toBe(1);
});

test('Portalsuche: ein leerer Rechtsbestand ist geladen, kein Fehler', { tag: '@suche' }, async ({ page }) => {
  await prepareFunctionalPage(page);
  const calls = await withLawIndex(page, (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ origin: 'https://recht.example', entries: [] }) }));
  await page.goto('/suche/');

  const status = page.locator('[data-portal-search-status]');
  const input = page.locator('[data-portal-search-query]');
  const noResults = page.locator('[data-portal-search-empty]');
  const error = page.locator('[data-portal-search-error]');

  await expect(status).toContainText('Geben Sie einen Begriff ein');
  await expect(noResults).toBeHidden();
  await expect(error).toBeHidden();

  await input.fill('Kreisreform');
  await expect(page.locator('[data-portal-search-root]')).toHaveAttribute('data-law-status', 'loaded');
  await expect(page.locator('[data-portal-search-law-status]')).toHaveCount(0);
  await expect(page.locator('[data-portal-search-groups] .search-hit')).not.toHaveCount(0);
  await expect(page.locator('[data-portal-search-status]')).not.toContainText('werden geladen');
  expect(calls()).toBe(1);
  await input.fill('zzzznichtvorhanden');
  await expect(status).toContainText('Keine Treffer für');
  await expect(page.locator('[data-portal-search-groups] .search-hit')).toHaveCount(0);
  await expect(noResults).toBeVisible();
  await expect(error).toBeHidden();
  await expect(page.locator('[data-portal-search-law-status="error"]')).toHaveCount(0);
  expect(calls()).toBe(1);
});

test('Der Wechsel zur Rechtssuche erhält die Suchwörter des Ausgabentreffers', { tag: '@suche' }, async ({ page }) => {
  await prepareFunctionalPage(page);
  const documents = (await loadAllVerkuendungen()).filter((issue) =>
    issue.entries.length === 1 && issue.entries[0].textSections?.length);
  const references = (await loadTopics()).flatMap((topic) => topic.rechtsgrundlagen);
  const target = references.find(({ publicationSlug }) => documents.some((issue) => issue.slug === publicationSlug));
  expect(target).toBeDefined();
  const words = target!.label.match(/\p{L}{4,}/gu)!;
  const query = words.slice(0, 2).join(' ');
  await page.goto('/suche/?q=' + encodeURIComponent(query));
  const path = '/verkuendungen/' + target!.publicationSlug + '/';
  await expect(page.locator('[aria-labelledby="search-group-law"] .search-hit h3 a[href$="' + path + '"]')).toHaveCount(1);

  // Die Portal-Suite läuft auch ohne Worker. Nur die Navigation zur fremden Origin
  // abfangen. Der zweite Test prüft die übergebene Anfrage gegen die lokale D1.
  const destination = new URL('/suche/', siteUrls.law);
  await page.route(destination.href + '**', (route) => route.fulfill({ status: 204 }));
  const request = page.waitForRequest((req) => req.isNavigationRequest() && req.url().startsWith(destination.href));
  await page.getByRole('link', { name: 'Alle Treffer in der Rechtssuche' }).click();
  expect(new URL((await request).url()).searchParams.get('q')).toBe(query);
});
