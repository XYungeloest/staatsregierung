import { expect } from '@playwright/test';
import { siteUrls } from '../packages/shared/src/config/site-routing.ts';
import {
  currentDocuments,
  currentNormOfOrigin,
  lawUrl,
  multiVersionNorm,
  publicationIndex,
  searchWordOf,
  withWorkerRecovery,
} from './helpers/law-runtime.ts';
import { selectedSiteTargets, siteTest, prepareFunctionalPage, currentSearchWord, searchSettled } from './helpers/browser.ts';

siteTest(['portal'])('Startseite bietet Suche, Ministerien, mobile Navigation und 115-Orientierung', { tag: '@release' }, async ({ page }) => {
  await prepareFunctionalPage(page);
  await page.goto('/');

  await expect(page.locator('h1')).toBeVisible();
  await expect(page.locator('.home-ministry-list a')).not.toHaveCount(0);
  await expect(page.locator('.home-resource-card', { hasText: 'Neueste Verkündung' }).getByRole('link')).toBeVisible();
  await expect(page.locator('[data-visual-section="home-current-topics"]')).toBeVisible();
  const advice = page.locator('.service-band__item', { hasText: 'Behördennummer 115' });
  await expect(advice).toHaveAttribute('href', '/service/kontakt/#behoerdennummer-115');
  const search = page.getByRole('search');
  await expect(search).toHaveCount(1);
  await search.getByRole('searchbox').fill('Kreisreform');
  await search.getByRole('button').click();
  await expect(page).toHaveURL(/\/suche\/\?q=Kreisreform/u);
  await expect(page.locator('[data-portal-search-status]')).toContainText('Treffer');
  await expect(page.getByRole('searchbox')).toHaveCount(1);
  await advice.click();
  const orientation = page.locator('#behoerdennummer-115');
  await expect(orientation).toBeInViewport();
  await expect(orientation).toContainText('Orientierung');
  await expect(orientation.getByRole('link')).toHaveAttribute('href', '/staatsregierung/kabinett/');
  await expect(page.locator('a[href="tel:115"]')).toHaveCount(0);

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  const mobileMenu = page.locator('.mobile-nav');
  await mobileMenu.locator(':scope > summary').click();
  await expect(mobileMenu.locator('.mobile-nav__panel')).toBeVisible();
  await expect(mobileMenu.getByRole('link', { name: 'Leichte Sprache', exact: true })).toBeVisible();
  await expect(mobileMenu.getByRole('link', { name: 'Gebärdensprache', exact: true })).toBeVisible();
  // Der zweite Schalter darf beim Fokussieren unter dem Zeiger nicht wegrutschen.
  const sections = mobileMenu.locator('.area-disclosure');
  await sections.nth(0).locator('summary').click();
  await expect(sections.nth(0)).toHaveJSProperty('open', true);
  await sections.nth(1).locator('summary').click();
  await expect(sections.nth(0)).toHaveJSProperty('open', false);
  await expect(sections.nth(1)).toHaveJSProperty('open', true);
  await page.keyboard.press('Escape');
  await expect(sections.nth(1).locator('summary')).toBeFocused();
  await mobileMenu.getByRole('link', { name: 'Portal durchsuchen' }).click();
  await expect(page.locator('#home-portal-search')).toBeFocused();
  await expect(page.locator('.mobile-nav__panel')).toBeHidden();
});

siteTest(['portal', 'law'])('alle ausgelieferten Routentypen tragen dieselbe vollständige Buildkennung', { tag: '@release' }, async ({ page, request }) => {
  let normPath: string | undefined;
  let publicationSlug: string | undefined;
  if (selectedSiteTargets.includes('law')) {
    normPath = (await currentDocuments(request))[0]?.currentUrl;
    publicationSlug = (await publicationIndex(request)).latestPublication?.slug;
    expect(normPath).toBeTruthy();
    expect(publicationSlug).toBeTruthy();
  }

  const routes = [
    ...(selectedSiteTargets.includes('portal') ? ['/', '/recht/', '/sitemap.xml', '/search-index.json'] : []),
    ...(selectedSiteTargets.includes('law') ? [
      lawUrl('/'),
      lawUrl('/verfassung/'),
      lawUrl(normPath!),
      lawUrl(`/verkuendungen/${publicationSlug}/`),
      lawUrl('/api/suche.json'),
      lawUrl('/verkuendungen/index.json'),
    ] : []),
  ];
  let buildCommit = '';
  for (const route of routes) {
    const response = await request.get(route);
    expect(response.ok(), route).toBe(true);
    const routeCommit = response.headers()['x-portal-commit'];
    expect(routeCommit, route).toMatch(/^[0-9a-f]{40}$/u);
    buildCommit ||= routeCommit;
    expect(routeCommit, route).toBe(buildCommit);
  }

  await page.goto(selectedSiteTargets.includes('law') ? lawUrl('/verfassung/') : '/');
  await expect(page.locator('meta[name="build-commit"]')).toHaveAttribute('content', buildCommit);
});

siteTest(['portal'])('Haushalt: Jahrwechsel und Einzelplanfilter sind eindeutig bedienbar', async ({ page }) => {
  await prepareFunctionalPage(page);
  await page.goto('/haushalt/');

  // Einstieg: Jahreswahl über alle sichtbaren Haushaltsjahre und Vergleiche; genau eine Ansicht
  // ist sichtbar, die Statuszeile nennt die gewählte Ansicht.
  const dashboard = page.locator('[data-haushalt-jahreswahl]');
  await expect(dashboard).toBeVisible();
  const sichtbareAnsichten = dashboard.locator('[data-jahreswahl-ansicht]:visible');
  await expect(sichtbareAnsichten).toHaveCount(1);
  const vergleich = dashboard.locator('button[data-jahreswahl-option^="vergleich-"]').first();
  const ansicht = await vergleich.getAttribute('data-jahreswahl-option');
  await vergleich.click();
  await expect(vergleich).toHaveAttribute('aria-pressed', 'true');
  await expect(dashboard.locator(`[data-jahreswahl-ansicht="${ansicht}"]`)).toBeVisible();
  await expect(sichtbareAnsichten).toHaveCount(1);
  await expect(dashboard.locator('[data-jahreswahl-status]')).toContainText('Vergleich');

  await page.goto('/haushalt/2025-2026/einzelplaene/');
  const plans = page.locator('[data-budget-year-switcher]');
  await plans.getByRole('button', { name: 'Vergleich', exact: true }).click();
  const table = plans.locator('[data-budget-year-content="vergleich"] [data-budget-plan-table]');
  await expect(table).toBeVisible();
  const totalRows = await table.locator('[data-budget-plan-row]').count();
  expect(totalRows).toBeGreaterThan(1);
  const filterWord = searchWordOf((await table.locator('[data-budget-plan-row] th a').first().textContent()) ?? '');
  await table.locator('[data-budget-plan-filter="query"]').fill(filterWord);
  const visibleRows = await table.locator('[data-budget-plan-row]:visible').count();
  expect(visibleRows).toBeGreaterThanOrEqual(1);
  expect(visibleRows).toBeLessThan(totalRows);
  await expect(table.locator('[data-budget-plan-status]')).toContainText(`${visibleRows} von ${totalRows} Einzelplänen`);
});

siteTest(['portal'])('Portalsuche gruppiert nach Bereichen und lädt den Rechtsbestand erst bei Bedarf', async ({ page }) => {
  const requested: string[] = [];
  page.on('request', (request) => {
    const path = new URL(request.url()).pathname;
    if (path.startsWith('/search-index')) requested.push(path);
  });

  await page.goto('/suche/');
  await expect(page.locator('[data-portal-search-status]')).toContainText('Geben Sie einen Begriff ein');
  expect(requested, 'ohne Suchbegriff wird der Rechtsbestand nicht geladen').not.toContain('/search-index-recht.json');

  // Ein Bereichsname des Staatsportals führt zuerst auf dessen Einstieg.
  const sectionLabel = await page.locator('.site-header__nav .area-nav-link').first().innerText();
  await page.locator('[data-portal-search-query]').fill(sectionLabel);
  await expect(page.locator('#search-group-portal')).toBeVisible();
  await expect(page.locator('.search-group').first().locator('.search-hit').first()).toBeVisible();

  // Erfolgreiches Laden: der Rechtsindex wird genau einmal geholt und der Zustand ist `loaded`.
  await expect(page.locator('[data-portal-search-root]')).toHaveAttribute('data-law-status', 'loaded');
  await expect(page.locator('[data-portal-search-law-status]')).toHaveCount(0);
  expect(requested.filter((path) => path === '/search-index-recht.json'), 'genau eine Anfrage für den Rechtsindex').toHaveLength(1);

  // Der Bereichsfilter kann das Recht ausschließen.
  await page.locator('[data-portal-search-area]').selectOption('portal');
  await expect(page.locator('#search-group-law')).toHaveCount(0);
  await expect(page.locator('[data-portal-search-status]')).toContainText('0 im Recht');
});

siteTest(['portal'])('Bereichsmenüs öffnen mit Tastatur, schließen mit Escape und ordnen Sonderwege ihrem Bereich zu', { tag: '@kompatibilitaet' }, async ({ page }) => {
  await prepareFunctionalPage(page);
  await page.goto('/kreisreform/');
  await page.evaluate(() => document.fonts.ready);
  for (const width of [375, 1200, 1280, 1366]) {
    await page.setViewportSize({ width, height: 900 });
    const mobile = await page.locator('.mobile-nav > summary').isVisible();
    if (width === 375) expect(mobile).toBe(true);
    if (width === 1366) expect(mobile).toBe(false);
    if (mobile) await page.locator('.mobile-nav > summary').press('Enter');
    const nav = page.getByRole('navigation', { name: mobile ? 'Mobile Hauptnavigation' : 'Hauptnavigation', exact: true });
    const areas = nav.locator('.area-nav-link:visible, .area-law-link:visible');
    await expect(areas).toHaveCount(7);
    if (!mobile) {
      const row = await areas.evaluateAll(links => links.map(link => {
        const { top, bottom } = link.getBoundingClientRect();
        return { top, bottom };
      }));
      expect(Math.max(...row.map(r => r.top)), 'Alle Hauptziele teilen sich eine Zeile').toBeLessThan(Math.min(...row.map(r => r.bottom)));
    }
    await expect(nav.getByRole('link', { name: 'Land & Leute', exact: true })).toHaveAttribute('aria-current', 'location');
    const trigger = nav.getByLabel('Unterseiten zu Land & Leute', { exact: true });
    await trigger.press('Enter');
    const areaSearch = nav.getByRole('link', { name: 'Kreis und Bezirk finden' });
    await expect(areaSearch).toBeVisible();
    const reachable = await areaSearch.evaluate((link) => {
      const box = link.getBoundingClientRect();
      return link.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2));
    });
    expect(reachable, 'Der Menülink ist innerhalb des sichtbaren Menüs erreichbar').toBe(true);
    await areaSearch.focus();
    await page.keyboard.press('Escape');
    await expect(trigger).toBeFocused();
    await expect(areaSearch).toBeHidden();
    await expect(nav.getByRole('link', { name: 'OstRecht' })).toHaveAttribute('href', new URL('/', siteUrls.law).href);
    if (mobile) await page.keyboard.press('Escape');
  }
});

siteTest(['portal'])('Reformdossier bietet auf dem Smartphone ein aufklappbares Inhaltsverzeichnis', { tag: '@kompatibilitaet' }, async ({ page }) => {
  await prepareFunctionalPage(page);
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto('/themen/oeffentliche-wirtschaft-und-strukturwandel/');
  const contents = page.getByRole('navigation', { name: 'In diesem Dossier' });
  const section = contents.locator('a[href="#industrieprojekte"]');
  await expect(section).toBeHidden();
  await contents.locator('summary').press('Enter');
  await expect(section).toBeVisible();
  await section.click();
  await expect(page).toHaveURL(/#industrieprojekte$/u);
  await expect(section).toBeHidden();
  await expect(page.locator('#industrieprojekte')).toBeInViewport();
  await expect(section).toHaveAttribute('aria-current', 'location');
  await page.reload();
  await expect(section).toHaveAttribute('aria-current', 'location');
  await page.setViewportSize({ width: 1280, height: 920 });
  await expect(section).toBeVisible();
  await expect(section).toHaveAttribute('aria-current', 'location');

  const url = page.url();
  const active = contents.locator('a[aria-current="location"]');
  for (const id of ['auswirkungen', 'rechtsgrundlagen', 'auswirkungen']) {
    await page.locator('#' + id).evaluate(target => target.scrollIntoView({ block: 'start', behavior: 'instant' }));
    await expect(active).toHaveAttribute('href', '#' + id);
    expect(page.url()).toBe(url);
  }
});

siteTest(['law'])('OstRecht-Suche hält URL, Filterchips und Browserverlauf synchron', { tag: '@release' }, async ({ page, request }) => {
  // Stöbern mit Normtypfilter: alle Typen mit Treffern sind wählbar; die URL trägt den Zustand.
  const [law] = await currentDocuments(request, '&type=gesetz');
  const [regulation] = await currentDocuments(request, '&type=verordnung');
  expect(law && regulation, 'geltendes Gesetz und geltende Verordnung im Bestand').toBeTruthy();
  await page.goto(lawUrl('/suche/?type=gesetz'));
  await searchSettled(page);

  // Die Suche ist ein Bereich mit sichtbarer H1; sie benennt ihn.
  await expect(page.getByLabel('Suche im Landesrecht').getByRole('button', { name: 'Suchen' })).toBeVisible();
  await expect(page.getByLabel('Suchbereich')).toBeVisible();
  const lawType = page.locator('input[name="type"][value="gesetz"]');
  await expect(lawType).toBeChecked();
  await expect(page.locator('select[name="type"]')).toHaveCount(0);
  await expect(page.getByRole('button', { name: /Filter entfernen: Normtyp: Gesetz/u })).toBeVisible();

  const regulationType = page.locator('input[name="type"][value="verordnung"]');
  await lawType.uncheck();
  await regulationType.check();
  await expect(page).toHaveURL(/type=verordnung/u);
  await expect(page).not.toHaveURL(/type=gesetz/u);
  await expect(lawType).not.toBeChecked();
  await expect(regulationType).toBeChecked();

  await lawType.check();
  await expect(page.locator('input[name="type"]:checked')).toHaveCount(2);
  await expect(page).toHaveURL(/type=verordnung.*type=gesetz|type=gesetz.*type=verordnung/u);

  const inForce = page.locator('input[name="status"][value="in-force"]');
  await page.locator('[data-search-filter-panel="more"] > summary').click();
  await expect(inForce).toBeVisible();
  await inForce.check();
  await expect(page).toHaveURL(/type=gesetz.*status=in-force|status=in-force.*type=gesetz/u);
  await page.reload();
  await expect(lawType).toBeChecked();
  await expect(inForce).toBeChecked();

  await page.getByRole('button', { name: /Filter entfernen: Normtyp: Gesetz/u }).click();
  await expect(page).not.toHaveURL(/type=gesetz/u);
  await page.goBack();
  await expect(lawType).toBeChecked();
  await expect(inForce).toBeChecked();

  await page.getByRole('button', { name: 'Alle Filter löschen' }).click();
  await expect(page).toHaveURL(/\/suche\/(?:\?q=)?$/u);
  await searchSettled(page);
});

siteTest(['law'])('Fassungsvergleich zeigt jeden geänderten Paragraphen einmal mit markiertem Wortlaut und ohne Kontextblöcke', async ({ page, request }) => {
  const norm = await multiVersionNorm(request, { oldestHistorical: true });
  await page.goto(lawUrl(`/norm/${norm.slug}/vergleich/?von=${norm.historical.versionId}&bis=${norm.current.versionId}`));
  await expect(page.locator('[data-compare-output]')).toHaveAttribute('data-compare-pair', `${norm.historical.versionId}::${norm.current.versionId}`);
  const changedProvisions = page.locator('.norm-diff__provision--changed');
  expect(await changedProvisions.count()).toBeGreaterThan(0);
  // Genau eine Darstellung: nebeneinander, ohne Umschalter und ohne Wortlaut im Text.
  await expect(page.locator('[data-compare-mode], [data-version-compare] .r-segmented')).toHaveCount(0);
  for (const provision of await changedProvisions.all()) {
    const marks = await provision.locator('.norm-diff__side del, .norm-diff__side ins').count();
    expect(marks, 'jede geänderte Vorschrift markiert Streichung oder Einfügung').toBeGreaterThan(0);
    // Jede geänderte Einheit steht genau einmal links und einmal rechts, nie zusätzlich als
    // geglätteter Wortlaut.
    await expect(provision.locator('.norm-diff__side--before')).toHaveCount(1);
    await expect(provision.locator('.norm-diff__side--after')).toHaveCount(1);
    await expect(provision.locator('.norm-diff__side')).toHaveCount(2);
    await expect(provision.locator('.norm-diff__side--before > h3')).toHaveText(/^Fassung vom /u);
    await expect(provision.locator('.norm-diff__side--after > h3')).toHaveText(/^Fassung vom /u);
    // Der gegliederte Text erscheint je Spalte einmal: keine zwei Vorkommen desselben Absatzlabels.
    const labels = await provision.locator('.norm-diff__side--after .norm-subparagraph__label, .norm-diff__side--after .norm-text__label').allTextContents();
    expect(new Set(labels).size, 'kein Absatz doppelt in einer Spalte').toBe(labels.length);
  }
  await expect(page.locator('.norm-diff__context')).toHaveCount(0);
  // Der Vergleich ohne Paar zeigt die Auswahl und keinen Zwischenstand.
  await page.goto(lawUrl(`/norm/${norm.slug}/vergleich/`));
  await expect(page.locator('[data-version-compare] .norm-compare__form')).toBeVisible();
});

siteTest(['law'])('Ausgabeseiten lassen die verknüpfte Fassung auch mobil öffnen', { tag: '@release' }, async ({ page, request }) => {
  const { publications } = await publicationIndex(request);
  const issue = publications.find(({ entries }) => entries.some((entry) => entry.normSlug));
  expect(issue).toBeDefined();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(() => localStorage.setItem('ostrecht-portal-analytics-consent', 'rejected'));
  await page.goto(lawUrl(`/verkuendungen/${issue!.slug}/`));
  const link = page.locator('.r-issue__table td:last-child a[href^="/norm/"]').first();
  const href = await link.getAttribute('href');
  await link.click();
  await expect(page).toHaveURL(lawUrl(href!));
  await expect(page.locator('main h1')).toBeVisible();
});

siteTest(['law'])('Fassung als PDF wird im Worker erzeugt und für unbekannte Fassungen mit 404 beantwortet', { tag: '@release' }, async ({ request }) => {
  const norm = await multiVersionNorm(request);
  // Der dritte Durchgang wiederholt die geltende Fassung und wird aus dem Randzwischenspeicher beantwortet.
  for (const version of [norm.current, norm.historical, norm.current]) {
    const path = `/norm/${norm.slug}/version/${version.versionId}/fassung.pdf`;
    const response = await withWorkerRecovery(request, () => request.get(lawUrl(path)));
    expect(response.status(), path).toBe(200);
    expect(response.headers()['content-type'], path).toMatch(/^application\/pdf/u);
    expect(response.headers()['content-disposition'], path).toContain(`${norm.slug}-${version.versionId}.pdf`);
    expect(response.headers()['x-robots-tag'], path).toContain('noindex');
    const body = await response.body();
    expect(body.subarray(0, 5).toString('latin1'), path).toBe('%PDF-');
    expect(body.subarray(-5).toString('latin1'), path).toBe('%%EOF');
  }

  const missing = await request.get(lawUrl(`/norm/${norm.slug}/version/gibt-es-nicht/fassung.pdf`));
  expect(missing.status()).toBe(404);
});

siteTest(['law'])('Normbereiche, mobile Fassungsfolge und modale Inhaltsübersicht', { tag: '@kompatibilitaet' }, async ({ page, request }) => {
  await prepareFunctionalPage(page);
  const norm = await multiVersionNorm(request);
  await page.goto(lawUrl(norm.current.currentUrl));
  await page.locator('[data-norm-tab="facts"]').click();
  await expect(page.locator('.norm-facts')).toBeVisible();
  await expect(page.locator('.norm-workspace')).toBeHidden();
  await expect(page.locator('[data-norm-tab="facts"]')).toHaveAttribute('aria-current', 'page');
  await page.goBack();
  await expect(page.locator('.norm-workspace')).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  // Der Browser meldet den Media-Query-Wechsel asynchron nach der Größenänderung.
  await expect.poll(() => page.evaluate(() =>
    document.querySelector('.norm-aside__versions')!.getBoundingClientRect().top
      < document.querySelector('.norm-document')!.getBoundingClientRect().top,
  )).toBe(true);
  await page.locator('.norm-page-header [data-outline-open]').click();
  await expect(page.getByRole('dialog', { name: 'Inhalt der Vorschrift' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toBeHidden();

  await page.locator('.norm-page-header [data-outline-open]').click();
  const link = page.locator('dialog[open] [data-outline-link]:visible').first();
  const target = await link.getAttribute('data-outline-link');
  expect(target).toBeTruthy();
  await link.press('Enter');
  await expect(page.getByRole('dialog')).toBeHidden();
  await expect(page.locator('#' + target)).toBeFocused();
});

siteTest(['law'])('Zentrale Suche bietet Tastaturvorschläge und ein mobiles Filterblatt', { tag: '@kompatibilitaet' }, async ({ page, request }) => {
  await prepareFunctionalPage(page);
  await page.goto(lawUrl('/suche/'));
  const field = page.locator('[data-search-query]');
  await field.fill(await currentSearchWord(request));
  await expect(field).toHaveAttribute('aria-expanded', 'true');
  await field.press('ArrowDown');
  await expect(field).toHaveAttribute('aria-activedescendant', /option/u);
  await field.press('Escape');
  await expect(field).toHaveAttribute('aria-expanded', 'false');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.locator('[data-search-advanced] > summary').click();
  const dialog = page.getByRole('dialog', { name: 'Erweiterte Suche' });
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: 'Schließen', exact: true }).click();
  await expect(dialog).toBeHidden();
});

siteTest(['law'])('Mobiler Verlauf hält Kopier- und Druckziele unter den Kopfleisten bedienbar', async ({ page, request }) => {
  const norm = await currentNormOfOrigin(request, 'inherited-amended');
  await page.setViewportSize({ width: 390, height: 800 });
  await page.goto(lawUrl(norm.currentUrl));
  const consent = page.locator('[data-analytics-consent-reject]');
  if (await consent.isVisible()) await consent.click();
  const details = page.locator('[data-unit-history]').first();
  const summary = details.locator('summary');
  await summary.click();
  await expect(details.locator('.norm-unit__history-list li').first()).toBeInViewport();
  // Unmittelbar nach dem Öffnen messen. Keine weitere Aktion darf das Ergebnis freiscrollen.
  await expect.poll(() => details.evaluate((history) => {
    const tools = history.parentElement!.querySelector('.norm-unit__tools');
    const targets = [history.querySelector('summary'), history.querySelector('li'),
      tools?.querySelector('[data-copy-url]'), tools?.querySelector('button')];
    return targets.every((target) => {
      if (!target) return false;
      const rect = target.getBoundingClientRect();
      return rect.left >= 0 && rect.right <= innerWidth && rect.top >= 0 && rect.bottom <= innerHeight
        && [rect.top + 1, rect.bottom - 1].every((y) =>
          target.contains(document.elementFromPoint(rect.left + rect.width / 2, y)));
    });
  }), { message: 'Verlauf, Link und Drucken sind frei erreichbar' }).toBe(true);
  await summary.focus();
  await expect(summary).toBeFocused();
  await summary.press('Enter');
  await expect(details).not.toHaveAttribute('open', '');
});
