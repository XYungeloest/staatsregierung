import { expect, test } from '@playwright/test';
import {
  currentDocuments,
  editorialReferenceDate,
  lawUrl,
  multiVersionNorm,
  publicationIndex,
  searchApi,
} from '../helpers/law-runtime.ts';

test('Die Sitemap berücksichtigt Hinweise nach der letzten Rechtsänderung', async ({ request }) => {
  const payload = await searchApi(request, '?includeAmendments=1&versionScope=current');
  const changeBySlug = new Map(payload.hits.filter((entry) => entry.isCurrent).map((entry) => [entry.slug, entry.lastChangeDate ?? '']));
  expect(changeBySlug.size).toBeGreaterThan(5);

  const sitemap = await (await request.get(lawUrl('/sitemap.xml'))).text();
  const lastmodBySlug = new Map<string, string>();
  for (const [, slug, lastmod] of sitemap.matchAll(/<loc>[^<]*\/norm\/([^/<]+)\/<\/loc><lastmod>([^<]+)<\/lastmod>/gu)) {
    lastmodBySlug.set(slug, lastmod);
  }
  expect(lastmodBySlug.size).toBeGreaterThan(5);

  // lastmod meint die zuletzt geänderte Darstellung und liegt nie vor der Rechtsänderung.
  const compared = [...changeBySlug].filter(([slug, change]) => change && lastmodBySlug.has(slug));
  expect(compared.length).toBeGreaterThan(5);
  for (const [slug, change] of compared) {
    expect((lastmodBySlug.get(slug) ?? '') >= change, `${slug}: lastmod ${lastmodBySlug.get(slug)} < Rechtsänderung ${change}`).toBeTruthy();
  }
  // Der Vollbestand kann die Hinweisnorm hinter die erste Trefferseite schieben.
  // Weitere Seiten lesen, bis der belegte Unterschied gefunden ist; keine Norm fest verdrahten.
  let hasNotice = compared.some(([slug, change]) => (lastmodBySlug.get(slug) ?? '') > change);
  for (let offset = payload.hits.length; !hasNotice && offset < payload.total;) {
    const next = await searchApi(request, `?includeAmendments=1&versionScope=current&offset=${offset}`);
    if (!next.hits.length) break;
    for (const entry of next.hits.filter((hit) => hit.isCurrent)) {
      if (!entry.lastChangeDate || !lastmodBySlug.has(entry.slug)) continue;
      const lastmod = lastmodBySlug.get(entry.slug)!;
      expect(lastmod >= entry.lastChangeDate, `${entry.slug}: lastmod vor Rechtsänderung`).toBeTruthy();
      if (lastmod > entry.lastChangeDate) hasNotice = true;
    }
    offset += next.hits.length;
  }
  expect(hasNotice).toBeTruthy();
});

test('Rechtsentwicklung und Fundstellen bleiben als Adressen gültig und führen an ihren neuen Ort', async ({ request }) => {
  const redirects = [
    ['/rechtsentwicklung/', '/suche/'],
    ['/rechtsentwicklung/?origin=inherited-amended', '/suche/?origin=inherited-amended'],
    ['/fundstellen/', '/verkuendungen/?ansicht=eintraege'],
    ['/fundstellen/?year=2026', '/verkuendungen/?ansicht=eintraege&year=2026'],
  ];
  for (const [source, target] of redirects) {
    const response = await request.get(lawUrl(source), { maxRedirects: 0 });
    expect(response.status(), source).toBe(301);
    expect(response.headers().location, source).toBe(target);
  }
});

test('Amtliche Veröffentlichungen behalten Reihenfolge und Filter beim Ansichtswechsel', async ({ page }) => {
  await page.goto(lawUrl('/verkuendungen/'));
  const viewSwitch = page.getByRole('navigation', { name: 'Ansicht' });
  // Standardansicht sind die einzelnen Veröffentlichungen (P5); die Ausgaben bleiben eine zweite Ansicht.
  await expect(viewSwitch.locator('a[aria-current="page"]')).toHaveText('Veröffentlichungen');
  await expect(page.locator('[data-directory-count]')).toContainText(/Veröffentlichung/u);
  const entryDates = await page.locator('[data-directory-entry] time').evaluateAll(
    (nodes) => nodes.map((node) => node.getAttribute('datetime') ?? ''));
  expect(entryDates.length).toBeGreaterThan(0);
  expect(entryDates.length).toBeLessThanOrEqual(50);
  expect([...entryDates].sort().reverse(), 'Veröffentlichungen stehen mit der jüngsten Ausgabe zuerst').toEqual(entryDates);

  await viewSwitch.locator('a[data-view="ausgaben"]').click();
  await expect(page).toHaveURL(/ansicht=ausgaben/u);
  await expect(viewSwitch.locator('a[aria-current="page"]')).toHaveText('Ausgaben');
  await expect(page.locator('[data-directory-count]')).toContainText(/Ausgabe/u);
  const issueDates = await page.locator('[data-directory-entry] time').evaluateAll(
    (nodes) => nodes.map((node) => node.getAttribute('datetime') ?? ''));
  expect(issueDates.length).toBeGreaterThan(0);
  expect([...issueDates].sort().reverse(), 'Ausgaben stehen mit der jüngsten zuerst').toEqual(issueDates);
  const extents = page.locator('[data-publication-extent]');
  expect(await extents.count()).toBeGreaterThan(0);
  for (const text of await extents.evaluateAll((elements) => elements.map((element) => element.textContent?.trim() ?? ''))) {
    expect(text).toMatch(/^\d+ (Seite|Seiten|Eintrag|Einträge)$/u);
  }

  // Der Filter bleibt in der Ansicht: die Auswahl führt nicht zurück auf die Veröffentlichungen.
  await page.locator('[data-directory-filter] select[name="publication"]').selectOption({ index: 1 });
  await expect(page).toHaveURL(/ansicht=ausgaben/u);
  await expect(viewSwitch.locator('a[aria-current="page"]')).toHaveText('Ausgaben');
  await expect(page.locator('[data-directory-reset]')).not.toHaveAttribute('aria-disabled', 'true');
  // Die alte Ansichtsadresse bleibt gültig.
  await page.goto(lawUrl('/verkuendungen/?ansicht=eintraege'));
  await expect(viewSwitch.locator('a[aria-current="page"]')).toHaveText('Veröffentlichungen');
});

test('Das Protokoll verknüpft Verkündungsdatum und Ausgabe in der Zeile des jeweiligen Rechtsakts', { tag: '@bestand' }, async ({ page, request }) => {
  const { publications } = await publicationIndex(request);
  // Die Quelle unabhängig vom Protokoll über die Beziehung auf der Ausgabenseite ermitteln.
  for (const issue of publications.slice(0, 20)) {
    const path = `/verkuendungen/${issue.slug}/`;
    await page.goto(lawUrl(path));
    const links = await page.locator('.r-issue__table tbody tr').evaluateAll((rows) => rows.map((row) => ({
      act: row.querySelector('td:last-child a')?.getAttribute('href'),
      target: row.querySelector('td:nth-child(2) a')?.getAttribute('href'),
    })));
    for (const { act, target } of links) {
      if (!act?.startsWith('/norm/') || !target?.startsWith('/norm/')) continue;
      await page.goto(lawUrl(target + 'history/'));
      const row = page.locator('.norm-protocol tbody tr').filter({ has: page.locator(`a[href="${act}"]`) }).first();
      if (!await row.count()) continue; // Metadaten ohne eigene Verlaufszeile
      await expect(row.locator('td:nth-child(2) time')).toHaveAttribute('datetime', issue.date);
      await expect(row.locator('a[href^="/verkuendungen/"]')).toHaveAttribute('href', path);
      await expect(row.locator('a[href^="/verkuendungen/"]')).toContainText(issue.issue);
      return;
    }
  }
  throw new Error('Keine verknüpfte Änderung im Prüfbestand gefunden.');
});

test('unbekannte OstRecht-Pfade liefern die eigene deutsche Fehlerseite mit Status 404', async ({ page, request }) => {
  for (const path of ['/gibt-es-nicht/', '/norm/gibt-es-nicht/', '/verkuendungen/gibt-es-nicht/', '/sachgebiete/gibt-es-nicht/']) {
    const response = await request.get(lawUrl(path));
    expect(response.status(), path).toBe(404);
    const html = await response.text();
    expect(html, path).toContain('<html lang="de"');
    expect(html, path).toContain('Seite nicht gefunden');
    expect(html, path).not.toContain('404: Not Found');
  }
  const response = await page.goto(lawUrl('/norm/gibt-es-nicht/'));
  expect(response?.status()).toBe(404);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Seite nicht gefunden');
  await expect(page.getByRole('link', { name: 'Zur Rechtssuche' })).toBeVisible();
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', /noindex/u);
});

// Bestandstext bleibt außen vor: Normtext samt Inhaltsübersicht (sie führt die Überschriften der
// Einheiten), Beschreibungen der Verzeichniseinträge, Suchausschnitte und die Änderungsliste.
const CORPUS_TEXT_SELECTORS = '.norm-document, .norm-outline, .norm-outline-mobile, .r-norm-table, .search-hit__context, .search-hit__places, .norm-timeline, .norm-protocol, .r-home-changes__list';

test('Öffentliche Texte ohne Systemsprache', async ({ page, request }) => {
  const norm = await multiVersionNorm(request);
  const [current] = await currentDocuments(request);
  const index = await publicationIndex(request);
  expect(index.latestPublication, 'Verkündung im Bestand').toBeTruthy();
  const pages = [
    '/',
    '/suche/',
    '/gesetze/',
    '/a-z/',
    current.currentUrl,
    `/norm/${norm.slug}/history/`,
    norm.historical.url,
    `/verkuendungen/${index.latestPublication!.slug}/`,
    '/hilfe/',
  ];

  const blocked: Array<{ what: string; pattern: RegExp; exceptHelp?: boolean }> = [
    { what: 'maschinenlesbares Datum', pattern: /\b\d{4}-\d{2}-\d{2}\b/u },
    { what: 'Systemwort', pattern: /\b(?:gespeichert\w*|Datenbestand\w*|Anker\w*|strukturtragend\w*)\b/iu },
    { what: 'Stichtag außerhalb der Hilfe', pattern: /Stichtag\b/u, exceptHelp: true },
    { what: 'Auswahl „Alle Status“', pattern: /Alle Status/u },
    { what: 'Zähler in falscher Zahl', pattern: /\b1 (?:Vorschriften|Ausgaben|Nachweise|Einträge|Fassungen|Jahrgänge)\b/u },
  ];

  for (const path of pages) {
    const response = await request.get(lawUrl(path));
    expect(response.ok(), path).toBe(true);
    const text = await page.evaluate(({ html, selectors }) => {
      const doc = new DOMParser().parseFromString(html, 'text/html');
      const copy = doc.body;
      for (const element of copy.querySelectorAll(`script, style, template, ${selectors}`)) element.remove();
      return `${doc.title} ${copy.textContent ?? ''}`.replace(/\s+/gu, ' ').trim();
    }, { html: await response.text(), selectors: CORPUS_TEXT_SELECTORS });
    for (const { what, pattern, exceptHelp } of blocked) {
      if (exceptHelp && path === '/hilfe/') continue;
      const found = text.match(pattern);
      const context = found ? text.slice(Math.max(0, found.index! - 70), found.index! + 70) : '';
      expect(found, `${path}: ${what} „${found?.[0] ?? ''}“ in „…${context}…“`).toBeNull();
    }
  }
});

test('Änderungsdienst, RSS und jüngste Verkündung stimmen mit dem Bestand überein', { tag: '@bestand' }, async ({ page, request }) => {
  const referenceDate = editorialReferenceDate();
  await page.clock.setFixedTime(new Date(referenceDate + 'T10:00:00Z'));
  await page.goto(lawUrl('/'));
  const currentEntries = page.locator('[data-law-current-change-list] [data-law-change]:visible');
  const currentDates = await currentEntries.evaluateAll((entries) => entries.map((entry) => entry.getAttribute('data-effective-date') ?? ''));
  expect(currentDates.length).toBeGreaterThanOrEqual(3);
  expect(currentDates.every((date) => date <= referenceDate)).toBeTruthy();
  expect(currentDates.every((date, index) => index === 0 || currentDates[index - 1] >= date)).toBeTruthy();
  const currentLinks = await currentEntries.locator('a[href^="/norm/"]:not([href*="history"])').evaluateAll((links) => links.map((link) => link.getAttribute('href') ?? ''));
  expect(new Set(currentLinks).size).toBe(currentLinks.length);
  const futureDates = await page
    .locator('[data-law-future-change-list] [data-law-change]:visible')
    .evaluateAll((entries) => entries
      .map((entry) => entry.getAttribute('data-effective-date'))
      .filter((date): date is string => Boolean(date)));
  expect(futureDates.every((date) => date > referenceDate)).toBeTruthy();
  const index = await publicationIndex(request);
  const latestPublication = index.latestPublication;
  expect(latestPublication).toBeTruthy();
  const latestPublicationLabel = latestPublication!.label;
  await expect(page.locator('.r-home-publications__table tbody tr').first()).toContainText(latestPublicationLabel);
  const link = page.locator('.r-home-changes .r-section-head a[data-change-feed]');
  await expect(link).toHaveText('RSS');
  const href = (await link.getAttribute('href'))!;
  expect(href).toBe('/aenderungsdienst/rss.xml');
  await expect(page.locator('head link[rel="alternate"][type="application/rss+xml"]')).toHaveAttribute('href', href);
  const response = await request.get(lawUrl(href));
  expect(response.status()).toBe(200);
  expect(response.headers()['content-type']).toMatch(/application\/rss\+xml/u);
  const xml = await response.text();
  expect(xml).toMatch(/^<\?xml version="1\.0" encoding="UTF-8"\?>\n<rss version="2\.0"/u);
  const changes = page.locator('[data-law-change-list] [data-law-change]');
  expect((xml.match(/<item>/gu) ?? []).length).toBe(await changes.count());
  const ids = [...xml.matchAll(/<guid[^>]*>([^<]+)/gu)].map((match) => match[1]);
  expect(new Set(ids).size).toBe(await changes.count());
  for (const list of await page.locator('[data-law-change-list]').all()) {
    const dates = await list.locator('time').evaluateAll((times) => times.map((time) => (time as HTMLTimeElement).dateTime));
    for (const date of dates.slice(5)) expect(date).toBe(dates[4]);
    const more = list.locator('li[id]');
    if (await more.count()) {
      const link = page.locator('a[href="#' + await more.getAttribute('id') + '"]');
      await expect(link).toContainText(String(dates.length - 5) + ' weitere');
      await link.press('Enter');
      await expect(more).toBeFocused();
      await expect(list.locator('li:visible')).toHaveCount(dates.length);
    }
  }
  expect((xml.match(/<item>/gu) ?? []).length).toBeGreaterThan(0);
  for (const [, date] of xml.matchAll(/<pubDate>([^<]+)<\/pubDate>/gu)) expect(date).toMatch(/^[A-Z][a-z]{2}, \d{2} [A-Z][a-z]{2} \d{4} \d{2}:\d{2}:\d{2} GMT$/u);
  // Jeder Eintrag führt auf den Änderungsverlauf einer Vorschrift.
  for (const [, itemLink] of xml.matchAll(/<link>([^<]+)<\/link>/gu)) if (itemLink.includes('/norm/')) expect(itemLink).toMatch(/\/norm\/[^/]+\/history\/$/u);
  // Kein Eintrag in der Sitemap.
  const sitemap = await (await request.get(lawUrl('/sitemap.xml'))).text();
  expect(sitemap).not.toContain('rss.xml');
  // Eine Erstwirkung muss auf dasselbe Datum wie der Geltungsbeginn in den Vorschriftendaten fallen.
  const initial = page.locator('[data-law-change-list] [data-change-type="initial"]').first();
  if (await initial.count()) {
    const effectiveDate = await initial.getAttribute('data-effective-date');
    const href = await initial.locator('a').first().getAttribute('href');
    expect(effectiveDate).toBeTruthy();
    expect(href).toBeTruthy();
    await page.goto(lawUrl(href!));
    await page.locator('[data-norm-tab="facts"]').click();
    const normFacts = page.locator('[data-visual-section="norm-facts"]');
    await expect(normFacts.locator('dt').filter({ hasText: /^Inkrafttreten$/u }).locator('+ dd time'))
      .toHaveAttribute('datetime', effectiveDate!);
  }
  await page.goto(lawUrl('/verkuendungen/'));
  await expect(page.locator('[data-directory-entry]').first()).toContainText(latestPublicationLabel);
});
