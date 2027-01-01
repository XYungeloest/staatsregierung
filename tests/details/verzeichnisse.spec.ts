import { expect, test } from '@playwright/test';
import { siteUrls } from '../../packages/shared/src/config/site-routing.ts';
import { loadTopics } from '../../packages/shared/src/lib/portal/norm-portal-content.ts';
import { fixtureRole, lawUrl, publicationIndex, searchApi, searchWordOf, suggestions } from '../helpers/law-runtime.ts';

test('Normverzeichnis filtert und paginiert serverseitig; die Buchstabenleiste zeigt alle Buchstaben', async ({ page }) => {
  await page.goto(lawUrl('/gesetze/'));
  // Ohne Filter: Ergebniszahl unter der Leiste, „Zurücksetzen“ vorhanden, aber inaktiv.
  await expect(page.locator('[data-directory-count]')).toContainText(/Vorschrift/u);
  await expect(page.locator('[data-directory-reset]')).toHaveAttribute('aria-disabled', 'true');
  expect(await page.locator('[data-directory-entry]').count()).toBeLessThanOrEqual(50);
  // Alle 27 Buchstabengruppen sind sichtbar; unbelegte sind inaktiv statt entfernt.
  const letters = page.locator('.letter-nav [data-index-letter]:not([data-index-letter=""])');
  await expect(letters).toHaveCount(27);
  expect(await page.locator('.letter-nav span[aria-disabled="true"]').count()).toBeGreaterThan(0);

  const filterWord = searchWordOf((await page.locator('[data-directory-entry] a').first().textContent()) ?? '');
  const query = page.locator('[data-directory-filter] input[name="q"]');
  await query.fill(filterWord);
  await page.locator('[data-directory-filter]').getByRole('button', { name: 'Filtern' }).click();
  await expect(page).toHaveURL(new RegExp(`q=${encodeURIComponent(filterWord)}`, 'u'));
  await expect(page.locator('[data-directory-count]')).toContainText(/passen zur Auswahl/u);
  await expect(page.locator('[data-directory-entry]').first()).toContainText(new RegExp(filterWord, 'iu'));
  await expect(page.locator('a[data-directory-reset]')).toBeVisible();
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', /noindex/u);

  // Sprung in eine Buchstabengruppe behält den Filter; Zurück stellt den vorherigen Zustand wieder her.
  const letter = page.locator('.letter-nav a[data-index-letter]:not([data-index-letter=""])').first();
  const letterValue = await letter.getAttribute('data-index-letter');
  await letter.click();
  await expect(page).toHaveURL(new RegExp(`buchstabe=${letterValue}`, 'u'));
  await expect(page).toHaveURL(new RegExp(`q=${encodeURIComponent(filterWord)}`, 'u'));
  await expect(page.locator('.letter-nav a[aria-current="page"]')).toHaveText(letterValue ?? '');
  await page.goBack();
  await expect(query).toHaveValue(filterWord);
  await expect(page.locator('[data-directory-entry]').first()).toContainText(new RegExp(filterWord, 'iu'));

  // Zurücksetzen führt auf das ungefilterte Verzeichnis.
  await page.locator('a[data-directory-reset]').click();
  await expect(page).toHaveURL(lawUrl('/gesetze/'));
  await expect(page.locator('[data-directory-reset]')).toHaveAttribute('aria-disabled', 'true');
});

test('Verzeichniszahlen und Suchtreffer zählen denselben Bestand', { tag: '@bestand' }, async ({ request }) => {
  // Die Zahlen stehen im ausgelieferten HTML. Kein Browserstart pro Buchstabe.
  const html = async (path: string) => {
    const response = await request.get(lawUrl(path));
    expect(response.status(), path).toBe(200);
    return response.text();
  };
  const directoryCount = async (path: string) => {
    const text = (await html(path)).match(/\sdata-(?:directory|index)-count[^>]*>([^<]+)/u)?.[1];
    if (!text) throw new Error('Zähler fehlt auf ' + path);
    if (/keine Vorschriften/u.test(text)) return 0;
    const match = text.match(/\d+/u);
    expect(match, `${path}: ${text}`).toBeTruthy();
    return Number(match![0]);
  };
  for (const [path, type] of [
    ['/gesetze/', 'gesetz'],
    ['/verordnungen/', 'verordnung'],
    ['/verwaltungsvorschriften/', 'verwaltungsvorschrift'],
    ['/foerderrichtlinien/', 'foerderrichtlinie'],
  ] as Array<[string, string]>) {
    const listed = await directoryCount(path);
    const found = await searchApi(request, `?type=${type}&versionScope=all&includeAmendments=1`);
    expect(found.total, `${path} gegen ?type=${type}`).toBe(listed);
  }
  // Nur verlinkte Buchstaben zählen. Der Herkunftsfilter kann einzelne Gruppen leeren.
  const letters = [...(await html('/a-z/')).matchAll(/<a\s[^>]*data-index-letter="([^"]+)"/gu)].map(match => match[1]);
  expect(letters.length).toBeGreaterThan(0);
  for (const origin of ['inherited-unchanged', 'ostdeutsch-original']) {
    let listed = 0;
    for (const letter of letters) {
      listed += await directoryCount(`/a-z/?buchstabe=${encodeURIComponent(letter)}&herkunft=${origin}`);
    }
    expect(listed, origin).toBeGreaterThan(0);
    const found = await searchApi(request, `?origin=${origin}&versionScope=all`);
    expect(found.total, `/a-z/?herkunft=${origin} gegen ?origin=${origin}`).toBe(listed);
  }
});

test('A–Z filtert serverseitig je Buchstabe und behält die Herkunft', async ({ page, request }) => {
  // Die alte Adresse bleibt erreichbar und führt mit ihrem Zustand auf den neuen Weg.
  const moved = await request.get(lawUrl('/archiv/?buchstabe=G&herkunft=inherited-unchanged'), { maxRedirects: 0 });
  expect(moved.status()).toBe(301);
  expect(moved.headers().location).toContain('/a-z/?buchstabe=G&herkunft=inherited-unchanged');

  await page.setViewportSize({ width: 800, height: 900 });
  await page.goto(lawUrl('/a-z/'));
  const overflow = await page.locator('.r-norm-table').first().evaluate((element) => element.scrollWidth - element.clientWidth);
  expect(overflow, 'A–Z rollt bei 800 px nicht waagerecht').toBeLessThanOrEqual(1);
  await expect(page.locator('.letter-nav a[aria-current="page"]')).toHaveText('A');
  expect(await page.locator('[data-index-list] tbody tr').count()).toBeGreaterThan(0);
  expect(await page.locator('[data-index-list] tbody tr').count()).toBeLessThanOrEqual(50);
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute('href', /\/a-z\/\?buchstabe=A$/u);

  // Buchstabenwechsel über die URL (ohne JavaScript nutzbar): nur Vorschriften dieser Gruppe.
  // Verglichen wird die Buchstabengruppe des Eintrags, nicht sein Titelanfang – die Einordnung
  // folgt dem Ordnungswort.
  const letterLinks = page.locator('.letter-nav a[data-index-letter]:not([data-index-letter=""]):not([aria-current="page"])');
  const letter = (await letterLinks.first().getAttribute('data-index-letter')) ?? 'B';
  await letterLinks.first().click();
  await expect(page).toHaveURL(new RegExp(`buchstabe=${letter}`, 'u'));
  await expect(page.locator('.letter-nav a[aria-current="page"]')).toHaveText(letter);
  const groups = await page.locator('[data-index-list] tbody tr').evaluateAll((nodes) => nodes.map((node) => (node as HTMLElement).dataset.indexLetter));
  expect(groups.length).toBeGreaterThan(0);
  expect(groups.every((group) => group === letter)).toBe(true);

  // Rechtsherkunft ist ein Filter der A–Z-Übersicht.
  const originFilter = page.locator('select[name="herkunft"]');
  await expect(originFilter).toBeVisible();
  expect(await originFilter.locator('option').count()).toBeGreaterThanOrEqual(4);
  await originFilter.selectOption('inherited-unchanged');
  await expect(page).toHaveURL(/herkunft=inherited-unchanged/u);
  await expect(page.locator('select[name="herkunft"]')).toHaveValue('inherited-unchanged');
  // Die Buchstabenleiste zählt den gesamten Bestand; unter dem Herkunftsfilter kann eine Gruppe
  // leer sein. Geprüft wird die erste Gruppe, die Vorschriften dieser Herkunft führt.
  const candidates = await page.locator('.letter-nav a[data-index-letter]:not([data-index-letter=""])').evaluateAll((nodes) => nodes.map((node) => node.getAttribute('data-index-letter') ?? ''));
  if (!await page.locator('[data-index-list] tbody tr').count()) {
    for (const candidate of candidates) {
      const url = lawUrl(`/a-z/?buchstabe=${encodeURIComponent(candidate)}&herkunft=inherited-unchanged`);
      const response = await request.get(url);
      expect(response.ok(), url).toBe(true);
      if ((await response.text()).includes('data-index-list')) {
        await page.goto(url);
        break;
      }
    }
  }
  const origins = await page.locator('[data-index-list] tbody tr').evaluateAll((nodes) => nodes.map((node) => (node as HTMLElement).dataset.origin));
  expect(origins.length).toBeGreaterThan(0);
  expect(origins.every((origin) => origin === 'inherited-unchanged')).toBe(true);
  const letterLink = page.locator('.letter-nav a[data-index-letter]:not([data-index-letter=""]):not([aria-current="page"])').first();
  const nextLetter = await letterLink.getAttribute('data-index-letter');
  await letterLink.click();
  await expect(page).toHaveURL(new RegExp(`buchstabe=${nextLetter}`, 'u'));
  await expect(page).toHaveURL(/herkunft=inherited-unchanged/u);
});

test('Registerseiten bewahren den Buchstaben bei Wechsel und Reload, ohne fremde Filter', async ({ page, request }) => {
  for (const path of ['/a-z/', '/a-z/stichwortregister/', '/a-z/abkuerzungen/']) {
    const response = await request.get(lawUrl(path));
    expect(response.status()).toBe(200);
    expect(response.headers()['cache-control']).toBe('public, max-age=300, s-maxage=3600');
  }
  await page.goto(lawUrl('/a-z/?buchstabe=A&herkunft=inherited-unchanged&seite=2'));
  const tabs = page.getByRole('navigation', { name: 'Zugänge' });
  await tabs.getByRole('link', { name: /^Stichwortregister/u }).click();
  expect(new URL(page.url()).pathname).toBe('/a-z/stichwortregister/');
  expect(new URL(page.url()).search).toBe('?buchstabe=A');
  const keyword = (await suggestions(request)).map(item => item.abbr).find(name => /^[B-Z][a-zA-Z]{2,}$/u.test(name));
  if (!keyword) throw new Error('Kein Kürzel für einen Buchstabenwechsel im Bestand');
  const letter = keyword[0];
  await page.locator(`.letter-nav a[data-index-letter="${letter}"]`).click();
  await page.reload();
  await expect(page.locator('.letter-nav a[aria-current="page"]')).toHaveText(letter);
  await expect(tabs.locator('[aria-current="page"]')).toHaveCount(1);
  await expect(tabs.locator('[aria-current="page"]')).toContainText('Stichwortregister');
  await expect(page.locator('[data-register-count]')).toBeVisible();
  await page.locator('[data-register-filter]').fill('Test');
  await page.locator('[data-register-filter-form] button').click();
  await tabs.getByRole('link', { name: /^Abkürzungen/u }).click();
  expect(new URL(page.url()).pathname).toBe('/a-z/abkuerzungen/');
  expect(new URL(page.url()).search).toBe('?buchstabe=' + letter);
  await page.reload();
  await expect(page.locator('.letter-nav a[aria-current="page"]')).toHaveText(letter);
  await expect(tabs.locator('[aria-current="page"]')).toContainText('Abkürzungen und Kurztitel');
  expect(new URL(page.url()).hash).toBe('');
  await expect(page.locator('[data-directory-list], [data-register-count]')).toHaveCount(0);
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute('href', new RegExp(`/a-z/abkuerzungen/\\?buchstabe=${letter}$`, 'u'));
  await expect(page).toHaveTitle(/Abkürzungen und Kurztitel/u);

  await page.goto(lawUrl(`/a-z/abkuerzungen/?buchstabe=${letter}&abkuerzung=${encodeURIComponent(keyword)}`));
  // Verglichen wird der gelesene Parameter, nicht die Schreibweise der Adresse: das Formular
  // schreibt Leerzeichen als `+`, eine gebaute Adresse als `%20`.
  await expect.poll(() => new URL(page.url()).searchParams.get('abkuerzung')).toBe(keyword);
  const entries = page.locator('[data-index-entry]');
  expect(await entries.count()).toBeGreaterThan(0);
  expect(await entries.count()).toBeLessThanOrEqual(100);
  await expect(page.locator('[data-index-filter-status]')).toContainText(`passen zu „${keyword}“`);
  await page.locator('[data-index-filter]').fill(keyword);
  await expect(page.locator('[data-index-filter-status]')).toContainText('dieser Seite');
  expect(await entries.evaluateAll((nodes) => nodes.filter((node) => !(node as HTMLElement).hidden).length)).toBeGreaterThan(0);
  await page.locator('[data-keyword-filter-form] button[type="submit"]').click();
  await expect.poll(() => new URL(page.url()).searchParams.get('abkuerzung')).toBe(keyword);
  await expect(page.locator('[data-index-filter-status]')).toContainText(`passen zu „${keyword}“`);

  // Ungültige Seiten fallen auf die letzte vorhandene Seite zurück, ohne Fehler.
  const response = await page.goto(lawUrl('/a-z/?buchstabe=A&seite=999'));
  expect(response?.status()).toBe(200);
  await expect(page.locator('[data-index-count]')).toContainText(/\d+ Vorschrift/u);
});

test('Förderrichtlinien sind nach Förderbereichen gegliedert und über Sprungziele erreichbar', { tag: '@bestand' }, async ({ page, request }) => {
  await page.goto(lawUrl('/foerderrichtlinien/'));
  const sections = page.locator('[data-funding-section]');
  const sectionCount = await sections.count();
  expect(sectionCount).toBeGreaterThan(0);
  await expect(page.locator('.letter-nav')).toHaveCount(0);

  const areas = await page.locator('[data-funding-link]').evaluateAll(
    (nodes) => nodes.map((node) => (node as HTMLElement).dataset.fundingLink ?? ''));
  expect(areas.length).toBe(sectionCount);
  for (const area of areas) {
    await expect(page.locator(`[data-funding-section="${area}"]`), area).toHaveCount(1);
  }

  // Ein Förderbereich lässt sich als Auswahl eingrenzen; die Adresse trägt sie.
  await page.locator('[data-directory-filter] select[name="bereich"]').selectOption(areas[0]);
  await expect(page).toHaveURL(new RegExp(`bereich=${areas[0]}`, 'u'));
  await expect(page.locator('[data-funding-section]')).toHaveCount(1);
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', /noindex/u);
  // Nur eine tatsächlich einem Programm zugeordnete Richtlinie trägt die beiden Rückwege.
  const programme = (await loadTopics()).flatMap(topic => topic.modules.flatMap(module =>
    module.type === 'funding' ? module.items.map(item => ({ topic: topic.slug, slug: item.normSlug })) : []))[0];
  const slug = process.env.OSTRECHT_D1_FIXTURE ? fixtureRole('foerderrichtlinie') : programme.slug;
  expect((await page.goto(lawUrl(`/norm/${slug}/`)))?.status()).toBe(200);
  const links = page.getByRole('navigation', { name: 'Förderung und Quellen' });
  if (process.env.OSTRECHT_D1_FIXTURE) {
    await expect(links).toHaveCount(0);
  } else {
    const issue = (await publicationIndex(request)).publications.find(issue => issue.entries.some(entry => entry.normSlug === slug));
    expect(issue, 'Ausgabe der Förderrichtlinie').toBeDefined();
    await expect(links.getByRole('link', { name: 'Förderbedingungen und Antragsstand' })).toHaveAttribute('href',
      new URL(`/themen/${programme.topic}/#programm-${slug}`, siteUrls.portal).href);
    await expect(links.getByRole('link', { name: /Zur Ausgabe/u })).toHaveAttribute('href', `/verkuendungen/${issue!.slug}/`);
  }
});
