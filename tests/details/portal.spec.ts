import { expect, test, type Locator } from '@playwright/test';
import { getVisibleSnapshotPeriods } from '../../apps/portal/src/lib/haushalt/perioden.ts';
import { loadEinzelplanOverlays } from '../../apps/portal/src/lib/haushalt/oeffentlich.ts';
import { getBudgetPeriodPlanUrl, getMinistryUrl } from '../../packages/shared/src/lib/portal/routes.ts';
import { loadPressReleases } from '../../packages/shared/src/lib/portal/norm-portal-content.ts';
import { legacyRoutes } from '../../apps/portal/src/config/legacy-routes.mjs';
import { prepareFunctionalPage } from '../helpers/browser.ts';

test('belegte Altadressen werden gezielt weitergeleitet und unbekannte Pfade bleiben 404', async ({ page, request }) => {
  expect(legacyRoutes.length).toBeGreaterThan(0);
  for (const { source, target } of legacyRoutes) {
    // Musterrouten ([slug]) werden mit einem Beispielsegment aufgerufen; der Server darf die
    // Zieladresse als Verzeichnis oder index.html ausliefern.
    const placeholder = source.match(/\[[^\]]+\]/u)?.[0];
    const requested = placeholder ? source.replace(placeholder, 'beispiel') : source;
    const expected = placeholder ? target.replace(placeholder, 'beispiel') : target;
    const response = await request.get(requested, { maxRedirects: 0 });
    expect(response.status(), requested).toBeGreaterThanOrEqual(300);
    expect(response.status(), requested).toBeLessThan(400);
    expect(response.headers().location?.replace(/\/index\.html$/u, ''), requested).toBe(expected.replace(/\/index\.html$/u, ''));
  }

  const missing = await page.goto('/diese-adresse-ist-nicht-belegt/');
  expect(missing?.status()).toBe(404);
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', 'noindex, follow');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Seite nicht gefunden');
  await expect(page.getByRole('heading', { name: 'Bereiche des Staatsportals' })).toBeVisible();
  await expect(page.locator('#error-search')).toBeVisible();
});

test('alte Rechtspfade führen ohne Kette permanent zur funktional gleichen OstRecht-Adresse', async ({ request }) => {
  // Musterpfade: die Weiterleitung ist generisch (/recht/<Weg>/* → OstRecht), unabhängig davon, ob die Norm existiert.
  const redirects = [
    ['/recht/suche/', '/suche/'],
    ['/recht/archiv/', '/a-z/'],
    ['/recht/verfassung/', '/norm/staatsverfassung-des-freistaates-ostdeutschland/'],
    ['/recht/norm/beispielnorm/', '/norm/beispielnorm/'],
    ['/recht/norm/beispielnorm/history/', '/norm/beispielnorm/history/'],
    ['/recht/norm/beispielnorm/version/2026-01-01/', '/norm/beispielnorm/version/2026-01-01/'],
    ['/recht/norm/beispielnorm/vergleich/', '/norm/beispielnorm/vergleich/'],
    ['/recht/verkuendungen/beispielblatt-2026-1/', '/verkuendungen/beispielblatt-2026-1/'],
    ['/recht/sachgebiete/beispielgebiet/', '/sachgebiete/beispielgebiet/'],
  ];

  for (const [source, target] of redirects) {
    const response = await request.get(source, { maxRedirects: 0 });
    expect(response.status(), source).toBe(301);
    expect(response.headers().location, source).toBe(`https://recht.freistaat-ostdeutschland.de${target}`);
  }
});

test('Rechtsbrücke führt mit einer Suche und eindeutigen Direktlinks zu OstRecht', async ({ page }) => {
  const response = await page.goto('/recht/');
  const main = page.locator('#main-content');
  const law = 'https://recht.freistaat-ostdeutschland.de';
  const directives = response?.headers()['content-security-policy']?.split(';').map(rule => rule.trim());
  expect(directives).toContain(`form-action 'self' ${law}/suche/`);
  await expect(main.getByRole('heading', { level: 1, name: 'Recht und Gesetzgebung' })).toBeVisible();
  await expect(main.locator('#law-bridge-orientation-title')).toBeVisible();
  for (const [name, path] of [
    ['OstRecht', '/'],
    ['Verfassung', '/norm/staatsverfassung-des-freistaates-ostdeutschland/'],
    ['Verkündungen', '/verkuendungen/'],
  ]) {
    await expect(main.getByRole('link', { name, exact: true })).toHaveAttribute('href', law + path);
    await expect(main.locator(`a[href="${law + path}"]`)).toHaveCount(1);
  }
  const form = main.getByRole('search');
  await expect(form).toHaveAttribute('action', law + '/suche/');
  await expect(main.locator(`a[href="${law}/suche/"]`)).toHaveCount(0);
  await page.route(law + '/**', route => route.fulfill({ contentType: 'text/html', body: '' }));
  const q = '§ 4 Rücklagen';
  await form.getByRole('searchbox', { name: 'Titel, Abkürzung oder Fundstelle' }).fill(q);
  await form.getByRole('button', { name: 'In OstRecht suchen' }).click();
  await expect(page).toHaveURL(law + '/suche/?' + new URLSearchParams({ q }));
});

test('Kontaktwegweiser behält den Fokus bei der Themenwahl', async ({ page }) => {
  await page.goto('/service/kontakt/');
  const contactSelect = page.locator('#contact-router-topic');
  await contactSelect.focus();
  await contactSelect.selectOption('presse');
  await expect(page.locator('[data-contact-router-status]')).toContainText('Presseanfragen');
  await expect(page.locator('[data-route-key="presse"]')).toBeVisible();
  await expect(contactSelect).toBeFocused();
});

for (const viewport of [{ width: 1440, height: 960 }, { width: 390, height: 844 }]) {
  test(`Karrierefilter bleibt bei Zurück und Vorwärts synchron (${viewport.width} px)`, async ({ page }) => {
    await prepareFunctionalPage(page);
    await page.setViewportSize(viewport);
    await page.goto('/service/karriere/');
    const cards = page.locator('.job-filter-card');
    const total = await cards.count();
    if (!total) {
      await expect(page.locator('#career-filter')).toHaveCount(0);
      await expect(page.locator('#einblicke')).toBeVisible();
      await expect(page.locator('#stellenarchiv')).toBeVisible();
      return;
    }
    const visible = page.locator('.job-filter-card:visible');
    const count = page.locator('#career-filter-count');
    const query = page.locator('#career-filter input');
    const selects = page.locator('#career-filter select');
    const title = await cards.first().locator('h3 a').innerText();
    const href = await cards.first().locator('h3 a').getAttribute('href');
    const filters = await cards.first().evaluate((el) => [el.dataset.ressort!, el.dataset.standort!, el.dataset.employmentType!]);
    const check = async (n: number) => {
      await expect(visible).toHaveCount(n);
      await expect(count).toHaveText(n + (n === 1 ? ' Stellenangebot sichtbar' : ' Stellenangebote sichtbar'));
      await expect(page.locator('#career-filter-empty')).toBeVisible({ visible: n === 0 });
    };
    await check(total);
    await query.fill(title);
    for (const [i, value] of filters.entries()) await selects.nth(i).selectOption(value);
    const matches = await visible.count();
    expect(matches).toBeGreaterThan(0);
    const open = async () => {
      await visible.first().locator('h3 a').press('Enter');
      await expect(page).toHaveURL(new URL(href!, page.url()).href);
    };
    await open();
    for (let turn = 0; turn < 2; turn++) {
      await page.goBack();
      await expect(query).toHaveValue(title);
      for (const [i, value] of filters.entries()) await expect(selects.nth(i)).toHaveValue(value);
      await check(matches);
      if (!turn) await page.goForward();
    }
    await query.fill('zzzz-kein-stellenangebot');
    await check(0);
    await page.locator('#career-filter button[type=reset]').click();
    await expect(query).toHaveValue('');
    for (const field of await selects.all()) await expect(field).toHaveValue('');
    await check(total);
    await open();
    await page.goBack();
    await check(total);
  });
}

test('Statistikeinwilligung ist gleichwertig, widerrufbar und tastaturbedienbar', async ({ page }) => {
  const requests: string[] = [];
  page.on('request', (request) => requests.push(request.url()));
  await page.route('https://www.googletagmanager.com/**', (route) => route.abort());
  await page.goto('/');
  expect(requests.some((url) => /googletagmanager|google-analytics/u.test(url))).toBe(false);
  const reject = page.locator('[data-analytics-consent-reject]');
  const accept = page.locator('[data-analytics-consent-accept]');
  await expect(reject).toBeVisible();
  await expect(accept).toBeVisible();
  const [rejectBox, acceptBox] = await Promise.all([reject.boundingBox(), accept.boundingBox()]);
  expect(Math.abs((rejectBox?.height ?? 0) - (acceptBox?.height ?? 0))).toBeLessThan(1);
  expect(Math.abs((rejectBox?.width ?? 0) - (acceptBox?.width ?? 0))).toBeLessThan(1);

  await reject.focus();
  await page.keyboard.press('Tab');
  await expect(accept).toBeFocused();
  await page.keyboard.press('Enter');
  await expect.poll(() => requests.some((url) => url.includes('googletagmanager.com/gtag/js'))).toBe(true);

  await page.goto('/service/datenschutz/');
  await page.locator('main [data-analytics-consent-reset]').click();
  await expect(reject).toBeFocused();
  await page.keyboard.press('Enter');
  await page.reload();
  const stored = await page.evaluate(() => localStorage.getItem('ostrecht-portal-analytics-consent'));
  expect(stored).toBe('rejected');
});

test('Pressearchiv filtert Akzente auf beiden Seiten und zählt nur die Archivliste', async ({ page }) => {
  await page.goto('/presse/pressemitteilungen/');
  const cards = page.locator('.press-release-filter-card');
  const count = await cards.count();
  expect(count).toBeGreaterThan(1);
  // Ein eindeutiger Titel mit Akzent oder Umlaut aus der tatsächlich ausgelieferten Liste.
  const titles = await cards.locator('a').allTextContents();
  const fold = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/ß/gu, 'ss');
  const name = titles.find((t) => t !== t.normalize('NFD') && titles.filter((other) => fold(other).includes(fold(t))).length === 1);
  expect(name).toBeTruthy();
  const input = page.locator('[data-role="press-release-filter"] input[type="search"]');
  const status = page.locator('#press-release-filter-count');
  for (const phrase of [name!.toUpperCase(), name!.normalize('NFD'), fold(name!)]) {
    await input.fill(phrase);
    await expect(cards.filter({ hasText: name! })).toBeVisible();
    await expect(page.locator('.press-release-filter-card:visible')).toHaveCount(1);
    await expect(status).toHaveText('1 Mitteilung sichtbar');
  }
  const numbered = (await loadPressReleases()).find(({ originalPdf }) => originalPdf?.href.match(/\/PM-\d{8}-\d+\.pdf$/u));
  if (numbered) {
    const id = numbered.originalPdf!.href.split('/').pop()!.replace('.pdf', '');
    for (const phrase of [id, 'PM ' + id.split('-').pop()]) {
      await input.fill(phrase);
      const match = cards.filter({ hasText: numbered.title });
      await expect(match).toBeVisible();
      await expect(match.locator('a').first()).toHaveAttribute('href', '/presse/pressemitteilungen/' + numbered.slug + '/');
      const visible = await page.locator('.press-release-filter-card:visible').count();
      if (phrase === id) expect(visible).toBe(1);
    }
  }
  await input.fill('testinvitacion-ohne-treffer');
  await expect(status).toHaveText('0 Mitteilungen sichtbar');
  await expect(page.locator('#press-release-filter-empty')).toBeVisible();
  await input.clear();
  await expect(status).toHaveText(`${count} Mitteilungen sichtbar`);
});

test('Regierung, Fachbehörden und unmittelbar unterstelltes Büro bleiben unterscheidbar', async ({ page }) => {
  await prepareFunctionalPage(page);
  await page.goto('/staatsregierung/');
  const council = page.locator('[data-council]');
  const urls = (links: Locator) => links.evaluateAll((items) => items.map((item) => item.getAttribute('href')).sort());
  const members = await urls(council.locator('article p a'));
  const agencies = await urls(council.locator('article li a'));
  expect(members.length).toBeGreaterThan(0);
  expect(new Set(members).size).toEqual(members.length);
  expect(new Set(agencies).size).toEqual(agencies.length);
  await expect(council.locator('article')).toHaveCount(members.length);
  const office = await page.locator('[data-council] + p a').getAttribute('href');
  expect(agencies).not.toContain(office);
  const areas = await council.locator('article').evaluateAll((cards) =>
    cards.map((card) => '/staatsregierung/#' + card.id).sort());
  await page.goto('/staatsregierung/kabinett/#ministerien');
  const navigation = page.getByRole('navigation', { name: 'Staatsrat & Behörden', exact: true });
  await expect(navigation).toBeVisible();
  await expect(navigation.getByRole('link', { name: 'Behörde finden', exact: true })).toHaveAttribute('aria-current', 'page');
  const directory = page.locator('[data-ministry-directory]');
  await expect(directory).toBeVisible();
  await expect(directory.locator('.agency-entry')).not.toHaveCount(0);
  await expect(directory.locator('a[href^="/staatsregierung/kabinett/"]').first()).toBeVisible();
  const profiles = await urls(directory.locator('[data-profile]'));
  expect(profiles).toEqual([...agencies, office].sort());
  expect([...new Set(await urls(directory.locator('a[href^="/staatsregierung/#"]')))]).toEqual(areas);
  expect(await urls(directory.locator('a[href$="#kontakt"]'))).toEqual(profiles.map((url) => url + '#kontakt').sort());
  const duplicates = () => page.locator('main ul, .agency-entry, #kontakt').evaluateAll((lists) =>
    lists.flatMap((list) => {
      const links = Array.from(list.querySelectorAll('a'), (link) => link.href);
      return links.filter((link, index) => links.indexOf(link) !== index);
    }));
  expect(await duplicates()).toEqual([]);
  // Das Verzeichnis und die fachliche Zuordnung bestimmen die Stichprobe vor dem Profilaufruf.
  const plan = getVisibleSnapshotPeriods().flatMap(({ id }) =>
    Object.entries(loadEinzelplanOverlays(id)).flatMap(([ep, overlay]) =>
      overlay.ministrySlugs.map(slug => ({ agency: getMinistryUrl(slug), href: getBudgetPeriodPlanUrl(id, ep) }))))
    .find(({ agency }) => agencies.includes(agency));
  if (!plan) throw new Error('Keine Fachbehörde mit zugeordnetem, freigegebenem Einzelplan gefunden');
  for (const url of [office, plan.agency]) {
    await page.goto(url!);
    await expect(page.locator('h1')).toContainText(url === office ? 'Büro' : 'Staatssekretariat');
    const label = url === office ? 'Kontakt zum Büro' : 'Kontakt zum Staatssekretariat';
    await expect(page.getByRole('link', { name: label })).toHaveAttribute('href', '#kontakt');
    await expect(page.locator('#kontakt')).toBeVisible();
    expect(await duplicates(), url!).toEqual([]);
    const plans = page.locator('[data-ressort-haushalt]');
    if (url === plan.agency) await expect(plans.locator(`table a[href="${plan.href}"]`)).toBeVisible();
    if (await plans.count()) {
      await expect(plans.locator('h2')).toHaveText('Zugeordnete Einzelpläne und Ansätze je Haushaltsjahr');
      await expect(plans.locator('table caption').first()).toBeVisible();
    } else await expect(page.locator('#ressort-haushalt')).toHaveCount(0);
  }
});

test('Leitmeldung zeigt auf der Detailseite ein geladenes Bild mit Nachweis und passender Vorschau', async ({ page }) => {
  await prepareFunctionalPage(page);
  await page.goto('/');
  const story = page.locator('.home-story');
  if (!await story.count()) {
    await expect(page.locator('.home-lead-feature')).toBeVisible();
    await expect(page.getByText('Vor Ort im Freistaat')).toHaveCount(0);
    return;
  }
  await expect(story).toHaveCount(1);
  const releases = await page.locator('main a[href^="/presse/pressemitteilungen/"]').evaluateAll((links) => links.map((a) => a.getAttribute('href')));
  expect(new Set(releases).size).toEqual(releases.length);
  const src = await story.locator('img').getAttribute('src');
  await story.getByRole('link').press('Enter');
  const figure = page.locator('main #bildnachweis');
  const photo = figure.locator('img');
  await expect(photo).toBeVisible();
  await expect(photo).toHaveAttribute('src', src!);
  await expect(photo).toHaveAttribute('alt', /\S/);
  await expect.poll(() => photo.evaluate((img: HTMLImageElement) => Math.min(img.naturalHeight, img.naturalWidth))).toBeGreaterThan(1);
  await expect(figure.locator('figcaption a').first()).toBeVisible();
  const url = await page.locator('meta[property="og:image"]').getAttribute('content');
  expect(new URL(url!).pathname).toBe(src);
});

test('Berufseinblicke bleiben erreichbar und Archivanzeigen werben nicht um Bewerbungen', async ({ page }) => {
  await prepareFunctionalPage(page);
  await page.goto('/service/karriere/');
  await expect(page.locator('#einblicke a').first()).toBeVisible();
  const archive = page.locator('#stellenarchiv');
  if (await archive.count()) {
    const jump = page.locator('a[href="#stellenarchiv"]').first();
    await jump.press('Enter');
    await expect(archive).toBeFocused();
    await expect(archive.locator('h2')).toContainText('(' + await archive.locator('.job-card').count() + ')');
    await archive.locator('.job-card h3 a').first().press('Enter');
    await expect(page.locator('main .status-notice')).toContainText('abgelaufen');
    await expect(page.locator('main a[href^="mailto:"]')).toHaveCount(0);
    await expect(page.getByRole('heading', { name: 'So bewerben Sie sich' })).toHaveCount(0);
  }
});
