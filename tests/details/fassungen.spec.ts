import { expect, test, type APIRequestContext, type Locator, type Page } from '@playwright/test';
import { loadNormMeta } from '../../packages/shared/src/lib/norms/loader.ts';
import { toDisplayText } from '../../packages/shared/src/lib/norms/presentation.ts';
import { buildFixtureNorms } from '../helpers/fixture-corpus.ts';
import { getNormTitleBlock } from '../../packages/shared/src/lib/norms/display.ts';
import { lawPaths } from '../../packages/shared/src/config/site-routing.ts';
import {
  currentDocuments,
  currentNormOfOrigin,
  editorialReferenceDate,
  fixtureSlugsWithRole,
  formatGermanDate,
  lawUrl,
  multiVersionNorm,
  publicationIndex,
  searchApi,
  type ApiDocument,
} from '../helpers/law-runtime.ts';
import { prepareFunctionalPage } from '../helpers/browser.ts';

const LEGAL_BASELINE_DATE = '2023-11-01';

async function openNormFacts(page: Page): Promise<Locator> {
  await page.locator('[data-norm-tab="facts"]').click();
  const facts = page.locator('[data-visual-section="norm-facts"]');
  await expect(facts).toHaveCount(1);
  return facts;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
}

test('Die Vorschriftendaten geben den Datierungshinweis der jeweiligen Norm wieder', { tag: '@bestand' }, async ({ page, request }) => {
  const { publications } = await publicationIndex(request);
  const slugs = new Set(publications.flatMap((issue) => issue.entries.map((entry) => entry.normSlug)));
  const fixture = process.env.OSTRECHT_D1_FIXTURE ? buildFixtureNorms() : undefined;
  let checked = 0;
  for (const slug of slugs) {
    if (!slug) continue;
    const meta = fixture ? fixture.find((norm) => norm.meta.slug === slug)?.meta : await loadNormMeta(slug);
    if (!meta?.dateNote) continue;
    await page.goto(lawUrl(`/norm/${slug}/daten/`));
    await expect(page.locator('#vorschriftendaten dt:text-is("Datierungshinweis") + dd')).toHaveText(toDisplayText(meta.dateNote));
    if (++checked === 3) break;
  }
  expect(checked).toBeGreaterThan(0);
});

test('Fassungstitel, Gültigkeitsdaten und Rechtsereignisse folgen dem redaktionellen Stichtag', async ({ page, request }) => {
  const norm = await multiVersionNorm(request);
  await page.goto(lawUrl(norm.historical.url));
  // Die Überschrift beginnt mit dem Kurztitel, wenn er vom Langtitel abweicht (getNormTitleBlock);
  // Langtitel und Abkürzung folgen in Klammern (Richtung E, Vorschriftskopf).
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(new RegExp(`^${escapeRegExp(norm.historical.shortTitle || norm.historical.title)}(?: \\(|$)`, 'u'));
  const facts = await openNormFacts(page);
  await expect(facts).toContainText(formatGermanDate(norm.historical.validFrom));
  if (norm.historical.validTo) await expect(facts).toContainText(formatGermanDate(norm.historical.validTo));
  await expect(facts.getByRole('button', { name: 'Link zu dieser Fassung kopieren' })).toBeVisible();
  await expect(facts.getByText('Dieser Link führt dauerhaft zu dieser Fassung.')).toBeVisible();

  await page.goto(lawUrl(norm.current.currentUrl));
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(new RegExp(`^${escapeRegExp(norm.current.shortTitle || norm.current.title)}(?: \\(|$)`, 'u'));
});

test('Vorschriftendaten und Staatsportal-Bezüge einer allgemeinen Normseite', async ({ page }) => {
  const [relatedSlug] = fixtureSlugsWithRole('portal-relations');
  expect(relatedSlug, 'Fixture-Rolle portal-relations').toBeTruthy();
  const relatedResponse = await page.goto(lawUrl(`/norm/${relatedSlug}/`));
  // Die Rolle beschreibt eine Vorschrift des synthetischen Testbestands; gegen den Vollbestand
  // gibt es sie nicht.
  test.skip(relatedResponse?.status() === 404, `Der laufende Bestand führt ${relatedSlug} nicht.`);
  const facts = await openNormFacts(page);
  await expect(facts).toContainText('Vollzitat');
  await expect(facts).toContainText('Rechtsstand');
  await expect(facts.getByRole('button', { name: 'Vollzitat kopieren' })).toBeVisible();
  await expect(facts.getByRole('button', { name: 'Link zur Vorschrift kopieren' })).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Werkzeuge zur Vorschrift' })).toHaveCount(1);

  await page.locator('[data-norm-tab="relations"]').click();
  const portalRelations = page.locator('[data-visual-section="norm-portal-relations"]');
  await expect(portalRelations.getByRole('heading', { name: 'Im Staatsportal' })).toBeVisible();
  await expect(portalRelations.locator('a[href^="https://freistaat-ostdeutschland.de/"]').first()).toBeVisible();
});

test('Normseiten zeigen Rechtsstand und Herkunft in einem gemeinsamen Hinweis', async ({ page, request }) => {
  const [original] = await currentDocuments(request, '&origin=ostdeutsch-original&type=gesetz&status=in-force');
  expect(original, 'geltendes Gesetz ostdeutscher Herkunft').toBeTruthy();
  await page.goto(lawUrl(original.currentUrl));
  const panel = await openNormFacts(page);
  await expect(panel.getByRole('heading', { name: 'Vorschriftendaten' })).toBeVisible();
  await expect(panel).toContainText(/Ostdeutsch neu geschaffen/u);
  await expect(panel).toContainText('Für die selbst verfassten Teile dieser Vorschrift gilt CC BY-NC 4.0');
  await expect(panel.getByRole('link', { name: 'CC BY-NC 4.0' })).toHaveAttribute('href', 'https://creativecommons.org/licenses/by-nc/4.0/deed.de');
  await expect(panel).toContainText(`Geltende Fassung, gültig ab ${formatGermanDate(original.validFrom)}`);
  await expect(panel).toContainText(`Rechtsstand vom ${formatGermanDate(editorialReferenceDate())}`);
  await expect(panel).not.toContainText('Stichtag');
  await expect(page.locator('.norm-page-header__status')).toContainText('in Kraft seit');
  await expect(page.locator('.status-notice')).toHaveCount(0);

  const amended = await currentNormOfOrigin(request, 'inherited-amended');
  await page.goto(lawUrl(amended.currentUrl));
  const amendedPanel = await openNormFacts(page);
  await expect(amendedPanel).toContainText(/Übernommen und ostdeutsch geändert/u);
  await expect(amendedPanel).toContainText('Für die eigenen urheberrechtlich geschützten Änderungen gilt CC BY-NC 4.0');
  await expect(amendedPanel).toContainText('dürfen auch kommerziell genutzt werden');
  // Änderungsvorschriften stehen mit Titel und Wirksamkeitstag, nicht als unbeschrifteter Verweis.
  await expect(amendedPanel).toContainText('Änderungsvorschriften');
  const amendmentLink = amendedPanel.locator('.norm-facts__amendment-table a').first();
  await expect(amendmentLink).toBeVisible();
  await expect(amendmentLink).toHaveAttribute('href', /^\/norm\//u);
  await expect(amendedPanel.getByRole('link', { name: new RegExp(`Ausgangsfassung vom ${formatGermanDate(LEGAL_BASELINE_DATE)}`, 'u') })).toBeVisible();
  await expect(amendedPanel.getByRole('link', { name: 'Mit Ausgangsrecht vergleichen' })).toBeVisible();

  await page.goto(lawUrl(`/norm/${amended.slug}/version/${LEGAL_BASELINE_DATE}/`));
  const baseline = await openNormFacts(page);
  await expect(baseline).toContainText('Historische Fassung');
  await expect(baseline).toContainText('übernommene sächsische Ausgangsrechtsstand');
  await expect(baseline).toContainText('dürfen auch kommerziell genutzt werden');
  await expect(baseline.getByRole('link', { name: 'CC BY-NC 4.0' })).toHaveCount(0);
  await expect(baseline.getByRole('link', { name: 'Amtliche sächsische Quelle' })).toBeVisible();
});

test('Primäre Navigation öffnet eigenständige Ansichten und bewahrt konkrete Fassungen', async ({ page, request }) => {
  await page.goto(lawUrl('/'));
  const mainNav = page.getByRole('navigation', { name: 'Hauptnavigation', exact: true });
  await expect(mainNav.getByRole('link')).toHaveText(['Sachgebiete', 'A–Z und Register', 'Amtliche Veröffentlichungen', 'Verfassung', 'Hilfe']);
  await expect(page.locator('#aenderungsdienst')).toBeVisible();
  await expect(mainNav.locator('a[href*="#"]')).toHaveCount(0);

  const norm = await multiVersionNorm(request);
  const sitemap = await (await request.get(lawUrl('/sitemap.xml'))).text();
  for (const path of ['/a-z/stichwortregister/', '/a-z/abkuerzungen/', `/norm/${norm.slug}/daten/`, `/norm/${norm.slug}/beziehungen/`, `/norm/${norm.slug}/version/${norm.historical.versionId}/daten/`, `/norm/${norm.slug}/version/${norm.historical.versionId}/beziehungen/`]) {
    expect(sitemap).toContain(`${path}</loc>`);
  }
  await page.goto(lawUrl(`/norm/${norm.slug}/history/`));
  const tabs = [['facts', 'daten', '.norm-facts'], ['relations', 'beziehungen', '.norm-relations']] as const;
  for (const [section, segment, content] of tabs) {
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    await expect(page.locator('.norm-tabs a[href*="#"]')).toHaveCount(0);
    await page.locator(`[data-norm-tab="${section}"]`).click();
    expect(new URL(page.url()).pathname).toBe(`/norm/${norm.slug}/${segment}/`);
    expect(new URL(page.url()).hash).toBe('');
    expect(await page.evaluate(() => window.scrollY)).toBe(0);
    await expect(page.locator(content)).toBeVisible();
    await expect(page.locator('.norm-tabs [aria-current="page"]')).toHaveCount(1);
    await expect(page.locator(`[data-norm-tab="${section}"]`)).toHaveAttribute('aria-current', 'page');
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute('href', new RegExp(`/norm/${norm.slug}/${segment}/$`, 'u'));
    await expect(page).toHaveTitle(section === 'facts' ? /Vorschriftendaten/u : /Rechtsbeziehungen/u);
    await expect(page.locator('meta[name="description"]')).toHaveAttribute('content', /.+/u);
    await expect(page.locator('meta[name="robots"][content*="noindex"]')).toHaveCount(0);
    if (section === 'facts') {
      const citationCell = page.locator('.norm-facts dt', { hasText: /^Fundstelle$/u }).locator('+ dd');
      const text = ((await citationCell.textContent()) ?? '').replace(/\s+/gu, ' ').trim();
      const primary = text.split('Stammfundstelle:')[0].trim();
      if (text.includes('Stammfundstelle:')) expect(text.split('Stammfundstelle:')[1].trim().toLowerCase()).not.toBe(primary.toLowerCase());
    }
  }
  await page.goto(lawUrl(norm.historical.url));
  const head = await page.locator('.norm-page-header').textContent();
  for (const [section, segment] of tabs) {
    await page.locator(`[data-norm-tab="${section}"]`).click();
    expect(new URL(page.url()).pathname).toBe(`/norm/${norm.slug}/version/${norm.historical.versionId}/${segment}/`);
    expect(await page.locator('.norm-page-header').textContent()).toBe(head);
    await expect(page.locator('.norm-band')).toContainText('HISTORISCHE FASSUNG');
    await expect(page.locator('[data-norm-tab="text"]')).toHaveAttribute('href', new RegExp(`/version/${norm.historical.versionId}/$`, 'u'));
    await expect(page.locator('[data-norm-tab="versions"]')).toHaveAttribute('href', new RegExp(`/norm/${norm.slug}/history/$`, 'u'));
    if (section === 'facts') await expect(page.locator('.norm-facts')).toContainText('Historische Fassung');
  }
  const redirect = await request.get(lawUrl('/verfassung/?ansicht=text'), { maxRedirects: 0 });
  expect(redirect.status()).toBe(308);
  expect(new URL(redirect.headers().location, lawUrl('/')).search).toBe('?ansicht=text');
  const path = `/norm/${norm.slug}/version/${norm.current.versionId}/`;
  await page.goto(lawUrl(path));
  for (const target of ['.norm-page-header [data-copy-url]', '.norm-aside [data-copy-url]']) {
    await expect(page.locator(target).first()).toHaveAttribute('data-copy-href', path);
  }
  await page.locator('[data-norm-tab="facts"]').click();
  expect(new URL(page.url()).pathname).toBe(`/norm/${norm.slug}/version/${norm.current.versionId}/daten/`);
  await page.goto(lawUrl(path + 'beziehungen/'));
  await page.emulateMedia({ media: 'print' });
  await expect(page.locator('.norm-relations')).toBeVisible();
  await page.emulateMedia({ media: 'screen' });
  const constitution = await page.goto(lawUrl(lawPaths.constitution));
  expect(constitution?.status()).toBe(200);
  await expect(mainNav.getByRole('link', { name: 'Verfassung' })).toHaveAttribute('aria-current', 'page');
  const constitutionVersion = await page.locator('.norm-timeline a[href*="/version/"]').first().getAttribute('href');
  expect(constitutionVersion).toBeTruthy();
  await page.goto(lawUrl(constitutionVersion!));
  await page.locator('[data-norm-tab="relations"]').click();
  await expect(mainNav.getByRole('link', { name: 'Verfassung' })).toHaveAttribute('aria-current', 'page');
});

test('Bereichsseiten funktionieren ohne JavaScript und unbekannte Fassungen bleiben 404', async ({ browser, request }) => {
  const norm = await multiVersionNorm(request);
  const context = await browser.newContext({ javaScriptEnabled: false });
  const page = await context.newPage();
  try {
    await page.goto(lawUrl(norm.historical.url));
    await page.locator('[data-norm-tab="facts"]').click();
    await expect(page.locator('.norm-facts')).toContainText('Historische Fassung');
    await page.locator('[data-norm-tab="relations"]').click();
    const relations = page.locator('.norm-relations');
    await expect(relations).toBeVisible();
    for (const link of await relations.getByRole('navigation', { name: 'Beziehungsarten' }).getByRole('link').all()) {
      const target = await link.getAttribute('href');
      await expect(relations.locator(target!)).toBeVisible();
    }
    for (const group of await relations.locator('.norm-relations__more').all()) {
      const firstLink = group.getByRole('link', { includeHidden: true }).first();
      await expect(firstLink).toBeHidden();
      await group.locator('summary').focus();
      await page.keyboard.press('Enter');
      await expect(firstLink).toBeVisible();
    }
    expect(new URL(page.url()).pathname).toBe(`/norm/${norm.slug}/version/${norm.historical.versionId}/beziehungen/`);
    await page.goto(lawUrl('/a-z/stichwortregister/?buchstabe=S'));
    await expect(page.locator('.letter-nav a[aria-current="page"]')).toHaveText('S');
    await page.getByRole('navigation', { name: 'Zugänge' }).getByRole('link', { name: /^Abkürzungen/u }).click();
    expect(new URL(page.url()).pathname).toBe('/a-z/abkuerzungen/');
    expect(new URL(page.url()).search).toBe('?buchstabe=S');
    for (const section of ['daten', 'beziehungen']) {
      const response = await request.get(lawUrl(`/norm/${norm.slug}/version/nicht-vorhanden/${section}/`));
      expect(response.status()).toBe(404);
    }
  } finally {
    await context.close();
  }
});

test('die verkündete Änderung im Normkopf nennt die Fundstelle der Änderungsvorschrift', { tag: '@bestand' }, async ({ page, request }) => {
  // Kandidat: eine geltende Vorschrift, deren Änderung verkündet, aber noch nicht wirksam ist –
  // die Startseite führt sie unter „Verkündet, noch nicht in Kraft“ als „wird geändert“.
  await page.goto(lawUrl('/'));
  const entries = page.locator('[data-law-future-change-list] li[data-change-type="amendment"]');
  // Die Startseite zeigt nur einen Ausschnitt. Bei vielen Erstverkündungen
  // können dort sämtliche echten Folgefassungen fehlen.
  let href: string | null = null;
  if (await entries.count()) {
    href = await entries.first().locator('.r-home-changes__norm').getAttribute('href');
    expect(href).toBeTruthy();
  } else {
    const { hits } = await searchApi(request, '?versionScope=all&includeAmendments=1');
    const candidate = hits.find((hit) => {
      const kinds = new Set([hit.versionKind, ...hit.otherVersions.map((v) => v.versionKind)]);
      return kinds.has('current') && kinds.has('future');
    });
    test.skip(!candidate, 'Keine gleichzeitig geltende und künftige Fassung im Suchergebnis.');
    href = candidate!.currentUrl;
  }
  await page.goto(lawUrl(href!));
  const slug = new URL(page.url()).pathname.split('/')[2];
  const future = page.locator('.norm-page-header__line .r-future-text a');
  await expect(future).toHaveCount(1);
  const text = ((await future.textContent()) ?? '').replace(/\s+/gu, ' ').trim();
  const cited = text.match(/verkündet \(([^()]*)\)$/u)?.[1];
  if (!cited) throw new Error(`Fundstelle fehlt in „${text}“`);
  // Bei gestaffeltem Inkrafttreten kann dieselbe Ausgabe beide Fassungen begründen.
  const stem = ((await page.locator('.r-kicker span', { hasText: /^Stammfundstelle/u }).textContent()) ?? '').replace(/^Stammfundstelle\s*/u, '').trim();
  // Die Suche kann bei mehreren künftigen Fassungen eine spätere Fassung liefern.
  // Maßgeblich ist hier genau die im Normkopf verlinkte nächste Fassung.
  const nextHref = await future.getAttribute('href');
  expect(nextHref, `nächste Fassung von ${slug}`).toBeTruthy();
  await page.goto(lawUrl(nextHref!));
  const citation = (await page.locator('#norm-full-citation').textContent()) ?? '';
  const lastParenthesis = [...citation.matchAll(/\(([^()]*)\)/gu)].at(-1)?.[1]?.trim();
  if (cited === stem) {
    // Das Vollzitat kann zusätzlich die Anfangsseite des Mantelgesetzes nennen.
    // Verifiziere in diesem Fall auch den konkreten Eintrag im Änderungsprotokoll.
    expect(lastParenthesis === cited || lastParenthesis?.replace(/\s+S\.\s+\d+$/u, '') === cited, citation).toBe(true);
    await page.goto(lawUrl(`/norm/${slug}/history/`));
    const eintrag = page.locator('tr.is-future').filter({ has: page.locator(`a[href="${nextHref}"]`) });
    await expect(eintrag.locator('.r-inline-list > span').first()).toHaveText(cited);
  } else {
    expect(cited).toBe(lastParenthesis);
  }
});

test('der Normkopf nennt den Änderungsakteur auf allen vier Ansichten gleich', async ({ page, request }) => {
  const norm = await multiVersionNorm(request);
  const lines: string[] = [];
  for (const path of [norm.current.currentUrl, `${norm.current.currentUrl}daten/`, `/norm/${norm.slug}/history/`, `/norm/${norm.slug}/vergleich/`]) {
    const response = await request.get(lawUrl(path));
    expect(response.ok(), path).toBe(true);
    lines.push(await page.evaluate(html => {
      const doc = new DOMParser().parseFromString(html, 'text/html');
      return doc.querySelector('.norm-page-header__line')?.textContent?.replace(/\s+/gu, ' ').trim() ?? '';
    }, await response.text()));
  }
  expect(lines[0]).toMatch(/zuletzt geändert durch \S/u);
  expect(new Set(lines).size, lines.join('\n')).toBe(1);
});

/** Erste geltende, übernommen und ostdeutsch geänderte Vorschrift, deren Fassung Marken gegen die Vorfassung trägt (die jüngste Fassung kann wortgleich sein, etwa nach einer Berichtigung). */
async function markedNorm(page: Page, request: APIRequestContext): Promise<ApiDocument | undefined> {
  for (const document of (await currentDocuments(request, '&origin=inherited-amended')).slice(0, 6)) {
    await page.goto(lawUrl(document.currentUrl));
    if (await page.locator('.norm-unit__change').count() > 0) return document;
  }
  return undefined;
}

test('Änderungen stehen am Ort der Änderung – im Text, in der Kopfzeile der Einheit und in der Übersicht', async ({ page, request }) => {
  await prepareFunctionalPage(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  // Eine geltende Vorschrift mit gespeicherter Vorfassung (übernommen und ostdeutsch geändert).
  const norm = await markedNorm(page, request);
  test.skip(!norm, 'Keine übernommene, geänderte Vorschrift mit Marken gegen die Vorfassung im Bestand.');
  const marks = page.locator('.norm-unit__change');
  expect(await marks.count(), 'geänderte oder neue Einheiten').toBeGreaterThan(0);
  const first = marks.first();
  await expect(first).toHaveText(/^(geändert|neu) mit Wirkung vom \d{2}\.\d{2}\.\d{4}$/u);
  const href = (await first.getAttribute('href')) ?? '';
  expect(href).toMatch(/\/vergleich\/\?von=[^&]+&bis=[^#]+#vergleich-/u);
  // Der geänderte Absatz trägt Randlinie und Fläche und sagt Vorlesern „geändert“.
  const changedAbs = page.locator('.norm-abs--changed');
  if (await changedAbs.count() > 0) {
    await expect(changedAbs.first().locator('.norm-abs__addr')).toContainText('geändert');
  }
  // Die Übersicht trägt die Kurzmarke mit vollständigem Text für Vorleser.
  const unitId = await first.locator('xpath=ancestor::section[@data-norm-unit][1]').getAttribute('id');
  const outlineMark = page.locator(`.norm-outline--desktop [data-outline-link="${unitId}"] .norm-outline__mark`);
  await expect(outlineMark).toHaveCount(1);
  await expect(outlineMark).toHaveAttribute('title', /mit Wirkung vom/u);
  await expect(outlineMark.locator('[aria-hidden="true"]')).toHaveText(/^(geänd\.|neu)$/u);
  // Der Link führt auf den Vergleich zur Vorfassung, dort trägt die Einheit denselben Anker.
  const unit = page.locator('[data-norm-unit]:has(.norm-unit__change)').first();
  const details = unit.locator('[data-unit-history]');
  await expect(details).toHaveCount(1);
  await expect(details.locator('summary')).toHaveText(/^Verlauf/u);
  // … dessen Liste aus /norm/<slug>/betroffen.json kommt: je Fassung ein Eintrag mit Datum, Änderungsvorschrift und Vergleichslink samt Anker.
  await details.locator('summary').click();
  const items = details.locator('.norm-unit__history-list li');
  await expect(items.first()).toBeVisible();
  const validFrom = (await page.locator('.norm-page-header__line .r-strong').textContent())?.match(/\d{2}\.\d{2}\.\d{4}/u)?.[0];
  // Der Verlauf umfasst auch bereits gespeicherte künftige Fassungen.
  const currentItem = items.filter({ hasText: validFrom! }).last();
  await expect(currentItem).toBeVisible();
  await expect(currentItem.locator('a')).toHaveAttribute('href', new RegExp(`/vergleich/\\?von=[^&]+&bis=[^#]+#vergleich-${unitId}$`, 'u'));
  expect(await currentItem.textContent()).toMatch(/^(geändert|neu): /u);
  await expect(currentItem.locator('a')).toHaveAttribute('href', href);
  for (const other of await page.locator('[data-norm-unit]:not(:has(.norm-unit__change))').all()) {
    const history = other.locator('[data-unit-history]');
    if (await history.count() > 0) await expect(history.locator('summary')).toHaveText(/^Verlauf · \d+$/u);
  }
  await currentItem.locator('a').click();
  await expect(page.locator(`#vergleich-${unitId}`)).toBeVisible();
  const hit = (await searchApi(request, '?versionScope=all&includeAmendments=1')).hits.find((entry) => entry.slug === norm!.slug);
  const earliest = hit ? [{ validFrom: hit.validFrom, url: hit.url }, ...hit.otherVersions].sort((left, right) => left.validFrom.localeCompare(right.validFrom))[0] : undefined;
  if (earliest) {
    await page.goto(lawUrl(earliest.url));
    await expect(page.locator('.norm-unit__change')).toHaveCount(0);
  }
});

test('der Fassungsvergleich verwechselt gewanderte Einheiten nicht mit neuen oder entfallenen', { tag: '@bestand' }, async ({ page, request }) => {
  const hits = (await searchApi(request, '?versionScope=all&includeAmendments=1')).hits
    .filter((hit) => [hit, ...hit.otherVersions].length >= 2);
  const pairs = hits.slice(0, 40).map((hit) => {
    const versions = [{ versionId: hit.versionId, validFrom: hit.validFrom }, ...hit.otherVersions].sort((left, right) => left.validFrom.localeCompare(right.validFrom));
    return { slug: hit.slug, from: versions.at(-2)!.versionId, to: versions.at(-1)!.versionId };
  });
  test.skip(pairs.length === 0, 'Keine Vorschrift mit zwei Fassungen in der Such-API.');
  for (const pair of pairs) {
    const response = await request.get(lawUrl(`/norm/${pair.slug}/vergleich/${pair.from}/${pair.to}.json`));
    expect(response.ok(), pair.slug).toBe(true);
    const payload = await response.json() as { provisions: Array<{ kind: string; type: string; headingOnly?: boolean; before?: { label?: string }; after?: { label?: string } }>; movedUnits?: number };
    const changes = payload.provisions.filter(({ headingOnly, type, kind }) =>
      !headingOnly && ['article', 'paragraph'].includes(type) && ['added', 'removed'].includes(kind));
    const labelsOf = async (versionId: string) => {
      const source = await request.get(lawUrl(`/norm/${pair.slug}/version/${versionId}/`));
      expect(source.ok(), source.url()).toBe(true);
      const labels = await page.evaluate(html => {
        const doc = new DOMParser().parseFromString(html, 'text/html');
        return [...doc.querySelector('#normtext')!.querySelectorAll('.norm-unit__label')].map(node => node.textContent?.replace(/\s+/gu, ' ').trim());
      }, await source.text());
      return new Set(labels);
    };
    const afterLabels = changes.some(entry => entry.kind === 'removed') ? await labelsOf(pair.to) : new Set();
    const beforeLabels = changes.some(entry => entry.kind === 'added') ? await labelsOf(pair.from) : new Set();
    for (const entry of changes) {
      const label = (entry.after ?? entry.before)?.label?.replace(/\s+/gu, ' ').trim() ?? '';
      if (entry.kind === 'removed') expect(afterLabels.has(label), `${pair.slug}: „${label}“ gilt als entfallen, steht aber in der Fassung ${pair.to}`).toBe(false);
      if (entry.kind === 'added') expect(beforeLabels.has(label), `${pair.slug}: „${label}“ gilt als neu, stand aber schon in der Fassung ${pair.from}`).toBe(false);
    }
    if ((payload.movedUnits ?? 0) > 0) {
      await page.goto(lawUrl(`/norm/${pair.slug}/vergleich/?von=${pair.from}&bis=${pair.to}`));
      await expect(page.locator('.norm-diff__header p')).toContainText('neu gegliedert');
      await expect(page.locator('[data-compare-count]')).toContainText('neu gegliedert');
      break;
    }
  }
});

test('das Änderungsprotokoll nennt je Fassung die betroffenen Einheiten', async ({ page, request }) => {
  const norm = await currentNormOfOrigin(request, 'inherited-amended');
  await page.goto(lawUrl(`/norm/${norm.slug}/history/`));
  await expect(page.locator('.norm-protocol thead th', { hasText: /^Betroffen$/u })).toHaveCount(1);
  const cells = page.locator('.norm-protocol [data-protocol-affected]');
  expect(await cells.count()).toBeGreaterThan(0);
  // Die entstandene Fassung nennt geänderte und neue Einheiten mit dem Gliederungszeichen des Normtexts …
  const texts = await cells.evaluateAll((elements) => elements.map((element) => element.textContent?.replace(/\s+/gu, ' ').trim() ?? ''));
  expect(texts.some((text) => /(geändert|neu|entfallen)/u.test(text)), texts.join(' | ')).toBe(true);
  // … die Ausgangsfassung die gesamte Vorschrift.
  expect(texts).toContain('gesamte Vorschrift');
  // Der Endpunkt liefert dieselben Angaben je Fassung.
  const response = await request.get(lawUrl(`/norm/${norm.slug}/betroffen.json`));
  expect(response.ok()).toBe(true);
  const payload = await response.json() as { versions: Array<{ versionId: string; text: string; changed: Array<{ anchor: string }>; added: unknown[]; amendments: string[] }> };
  expect(payload.versions.length).toBeGreaterThan(0);
  for (const version of payload.versions) {
    const cell = page.locator(`[data-protocol-affected="${version.versionId}"]`);
    if (await cell.count() > 0) await expect(cell).toHaveText(version.text || 'keine Einheit');
  }
  await page.setViewportSize({ width: 390, height: 844 });
  const lines = await page.locator('.norm-protocol thead th').evaluateAll((headings) => headings.map((heading) => {
    const range = document.createRange();
    range.selectNodeContents(heading);
    return range.getClientRects().length;
  }));
  expect(Math.max(...lines), 'Tabellenköpfe müssen auch mobil als Wörter lesbar bleiben').toBeLessThanOrEqual(4);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});
