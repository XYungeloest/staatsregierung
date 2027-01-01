import { expect, test } from '@playwright/test';
import { searchWordOf } from '../helpers/law-runtime.ts';
import { prepareFunctionalPage } from '../helpers/browser.ts';

test('Haushalt: Tabellenexport, Titelanker und Jahreswechsel', async ({ page }) => {
  await prepareFunctionalPage(page);
  const fehler: string[] = [];
  page.on('pageerror', (error) => fehler.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error') fehler.push(message.text());
  });

  await page.emulateMedia({ reducedMotion: 'reduce' });
  // Periode mit Datenbestand zur Laufzeit aus dem Einstieg ableiten (Link auf ihre Vorhaben).
  await page.goto('/haushalt/');
  const projekteLink = page.locator('a[href^="/haushalt/"][href$="/projekte/"]').first();
  test.skip((await projekteLink.count()) === 0, 'keine Haushaltsperiode mit Datenbestand im Build');
  const periode = ((await projekteLink.getAttribute('href')) ?? '').replace(/projekte\/$/u, '');
  const plans = page.locator('.section-hero__facts dt').filter({ hasText: 'Einzelpläne' }).locator('+ dd');
  const count = await plans.innerText();
  await page.evaluate(() => document.fonts.ready);
  await expect(plans).toHaveText(count, { useInnerText: true });

  // Einzelplanübersicht: Sortierung, Suche mit Statuszeile, Zurücksetzen, CSV-Export.
  await page.goto(`${periode}einzelplaene/`);
  const tabelle = page.locator('[data-haushalt-tabelle]').filter({ has: page.locator('[data-tabelle-werkzeuge]:not([hidden])') }).first();
  await expect(tabelle).toBeVisible();
  const zeilen = tabelle.locator('tbody tr:not([data-folgezeile])');
  const gesamt = await zeilen.count();
  expect(gesamt).toBeGreaterThan(1);
  expect(Number(count)).toBe(gesamt);
  const sortierKopf = tabelle.locator('thead th[data-sort]').nth(1);
  const sortierungVorher = await sortierKopf.getAttribute('aria-sort');
  await sortierKopf.locator('button').click();
  await expect(sortierKopf).not.toHaveAttribute('aria-sort', sortierungVorher ?? 'none');
  const wort = searchWordOf((await zeilen.first().locator('th, td').nth(1).textContent()) ?? '');
  await tabelle.locator('input[data-tabelle-suche]').fill(wort);
  await expect.poll(async () => tabelle.locator('tbody tr:not([data-folgezeile]):visible').count()).toBeLessThan(gesamt);
  await expect(tabelle.locator('[data-tabelle-status]')).toContainText(new RegExp(`von ${gesamt}\\b`, 'u'));
  const zuruecksetzen = tabelle.locator('button[data-tabelle-zuruecksetzen]:visible').first();
  if ((await zuruecksetzen.count()) > 0) await zuruecksetzen.click();
  else await tabelle.locator('input[data-tabelle-suche]').fill('');
  await expect.poll(async () => tabelle.locator('tbody tr:not([data-folgezeile]):visible').count()).toBe(gesamt);
  const download = page.waitForEvent('download');
  await tabelle.locator('button[data-tabelle-export]').click();
  expect((await download).suggestedFilename()).toMatch(/\.csv$/u);

  // Titelanker: erster Verweis auf #titel-… einer Kapitelseite trifft eine sichtbare Zeile.
  const ersterLink = async (muster: RegExp) => (await page.$$eval('a[href]', (links) => links.map((link) => link.getAttribute('href') ?? ''))).find((href) => muster.test(href));
  const plan = await ersterLink(new RegExp(`^${periode}einzelplaene/\\d{2}/$`, 'u'));
  expect(plan).toBeTruthy();
  await page.goto(plan!);
  const kapitel = await ersterLink(new RegExp(`^${plan}kapitel/\\d{4}/$`, 'u'));
  expect(kapitel).toBeTruthy();
  await page.goto(kapitel!);
  const titelAnker = await page.locator('a[href^="#titel-"]').first().getAttribute('href');
  expect(titelAnker).toBeTruthy();
  await page.goto(`${kapitel}${titelAnker}`);
  await expect(page.locator(titelAnker!)).toBeVisible();

  // Die breite Ansicht kehrt nach dem Drehen zurück. Eine ausdrückliche Auswahl bleibt bestehen.
  const jahrestabelle = page.locator('[data-haushalt-tabelle][data-year-view-schmal]').first();
  const schmal = await jahrestabelle.getAttribute('data-year-view-schmal');
  const aktiv = jahrestabelle.locator('button[data-year-view-value][aria-pressed="true"]');
  const viewport = page.viewportSize()!;
  const mobil = { width: 390, height: 844 };
  await expect(aktiv).toHaveAttribute('data-year-view-value', 'beide');
  await page.setViewportSize(mobil);
  await expect(aktiv).toHaveAttribute('data-year-view-value', schmal!);
  await page.setViewportSize(viewport);
  await expect(aktiv).toHaveAttribute('data-year-view-value', 'beide');
  await jahrestabelle.locator('button[data-year-view-value="veraenderung"]').click();
  await page.setViewportSize(mobil);
  await expect(aktiv).toHaveAttribute('data-year-view-value', 'veraenderung');
  await page.setViewportSize(viewport);
  expect(fehler, fehler.join('\n')).toEqual([]);
});

test('Haushaltssuche und Direktlink zum Download bleiben erreichbar', { tag: '@suche' }, async ({ page }) => {
  await prepareFunctionalPage(page);
  const index = await page.request.get('/haushalt/');
  const periode = (await index.text()).match(/href="(\/haushalt\/[^/"]+\/)projekte\/"/u)?.[1];
  test.skip(!periode, 'keine Haushaltsperiode mit Datenbestand im Build');
  await page.goto(`${periode}suche/`);
  const beispiel = page.locator('[data-haushalt-suche-beispiel]').first();
  await beispiel.click();
  await expect(page.locator('[data-haushalt-suche-status]')).toContainText(/Treffer/u, { timeout: 30_000 });
  const ergebnis = await page.locator('[data-haushalt-suche-ergebnis] a[href^="/haushalt/"]').first().getAttribute('href');
  expect(ergebnis).toBeTruthy();
  const antwort = await page.request.get(ergebnis!.replace(/#.*$/u, ''));
  expect(antwort.status(), ergebnis!).toBe(200);

  // Ein Direktlink aus der Suche darf nicht unter der festen Bereichsnavigation landen.
  await page.goto(`${periode}downloads/`);
  const dokument = page.locator('li[id^="vorlage-"] a[download]').first();
  if (await dokument.count()) {
    const id = await dokument.evaluate((link) => link.closest('li')!.id);
    await page.goto(`${periode}downloads/#${id}`);
    await expect.poll(() => dokument.evaluate((link) => {
      const { x, y } = link.getBoundingClientRect();
      return link.contains(document.elementFromPoint(x + 4, y + 4));
    })).toBe(true);
  }
});
