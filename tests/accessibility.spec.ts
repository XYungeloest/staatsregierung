import AxeBuilder from '@axe-core/playwright';
import { expect, test, type APIRequestContext, type Page } from '@playwright/test';

import { loadTopics } from '../packages/shared/src/lib/portal/norm-portal-content.ts';
import { normalizeSiteTargets } from '../scripts/lib/site-targets.mjs';
import { currentDocuments, currentNormOfOrigin, currentStructuredNormOfOrigin, fixtureRole, fixtureSearchWord, lawUrl, multiVersionNorm, publicationIndex, withWorkerRecovery } from './helpers/law-runtime.ts';

const selectedSiteTargets = normalizeSiteTargets(process.env.SITE_TARGETS);

/**
 * Barrierefreiheit repräsentativer Seiten beider Websites (axe, WCAG 2.2 AA) und des
 * Fokusindikators. Die Seiten sind als Rollen beschrieben („Normseite mit Fassungsvergleich“)
 * und werden zur Laufzeit aus dem gebauten Bestand aufgelöst: die Tests laufen unverändert gegen
 * Testfixture und Vollbestand, und eine Umbenennung einzelner Normen bricht sie nicht.
 */
type Resolve = (request: APIRequestContext) => Promise<string>;
interface AuditTarget { name: string; site: 'portal' | 'law'; resolve: Resolve }

const staticPage = (path: string): Resolve => async () => path;
const lawPage = (path: string): Resolve => async () => lawUrl(path);
/**
 * Suchadresse mit sicheren Treffern: Die Standardsuche zeigt nur geltende Fassungen, die
 * Autovervollständigung führt darüber hinaus künftig geltende Vorschriften. Der Suchbegriff kommt
 * deshalb aus einer Vorschrift mit geltender Fassung.
 */
const searchWithHits: Resolve = async (request) => {
  const term = (await currentDocuments(request)).find((entry) => entry.abbr)?.abbr ?? 'Gesetz';
  return lawUrl(`/suche/?q=${encodeURIComponent(term)}`);
};

/** Erster interner Link eines Musters auf einer statischen Portalseite (z. B. erstes Ressort). */
async function firstLink(request: APIRequestContext, path: string, pattern: RegExp): Promise<string> {
  return withWorkerRecovery(request, async () => {
    const response = await request.get(path);
    expect(response.ok(), path).toBe(true);
    const match = (await response.text()).match(pattern);
    expect(match, `${path}: kein Link nach ${pattern}`).toBeTruthy();
    return match![0].replace(/^href="/u, '').replace(/"$/u, '');
  });
}

/**
 * Seiten der ersten Haushaltsperiode mit eigenem Datenbestand (Periodenstart, Gesamtplan und
 * eine Kapitelseite mit Titeln). Nicht freigegebene Perioden entstehen nur im Vorschau-Build (HAUSHALT_VORSCHAU,
 * wie im PR-Build); fehlt eine solche Periode, liefert der Resolver '' und der Test wird
 * übersprungen.
 */
type BudgetUnterseite =
  | 'start'
  | 'gesamtplan'
  | 'einzelplaene'
  | 'einzelplan'
  | 'kapitel'
  | 'projekte'
  | 'projekt'
  | 'personal'
  | 'finanzierung'
  | 'ruecklagen'
  | 'finanzplanung'
  | 'downloads'
  | 'suche';

async function budgetSnapshotPage(request: APIRequestContext, unterseite: BudgetUnterseite): Promise<string> {
  return withWorkerRecovery(request, async () => {
    const einstieg = await request.get('/haushalt/');
    expect(einstieg.ok(), '/haushalt/').toBe(true);
    const periode = (await einstieg.text()).match(/href="(\/haushalt\/\d{4}-\d{4}\/)projekte\/"/u)?.[1];
    if (!periode) return '';
    if (unterseite === 'start') return periode;
    if (['gesamtplan', 'einzelplaene', 'projekte', 'personal', 'finanzierung', 'ruecklagen', 'finanzplanung', 'downloads'].includes(unterseite)) {
      return `${periode}${unterseite}/`;
    }
    if (unterseite === 'projekt') return firstLink(request, `${periode}projekte/`, new RegExp(`href="${periode}projekte/[a-z0-9-]+/"`, 'u'));
    if (unterseite === 'suche') {
      // Suche mit Treffern: das Beispielwort der Seite (data-haushalt-suche-beispiel).
      const response = await request.get(`${periode}suche/`);
      expect(response.ok(), `${periode}suche/`).toBe(true);
      const beispiel = (await response.text()).match(/data-haushalt-suche-beispiel="([^"]+)"/u)?.[1];
      return beispiel ? `${periode}suche/?q=${encodeURIComponent(beispiel)}` : `${periode}suche/`;
    }
    const plan = await firstLink(request, `${periode}einzelplaene/`, new RegExp(`href="${periode}einzelplaene/\\d{2}/"`, 'u'));
    if (unterseite === 'einzelplan') return plan;
    return firstLink(request, plan, new RegExp(`href="${plan}kapitel/\\d{4}/"`, 'u'));
  });
}

const auditTargets: AuditTarget[] = [
  { name: 'Startseite', site: 'portal', resolve: staticPage('/') },
  { name: 'Beteiligungsnavigator', site: 'portal', resolve: staticPage('/staatsregierung/beteiligungen/') },
  { name: 'Kabinett', site: 'portal', resolve: staticPage('/staatsregierung/kabinett/') },
  { name: 'Ressortseite', site: 'portal', resolve: (request) => firstLink(request, '/staatsregierung/kabinett/', /href="\/staatsregierung\/kabinett\/[a-z0-9-]+\/"/u) },
  { name: 'Regierungsmitglied', site: 'portal', resolve: (request) => firstLink(request, '/staatsregierung/mitglieder/', /href="\/staatsregierung\/mitglieder\/[a-z0-9-]+\/"/u) },
  { name: 'Haushalt', site: 'portal', resolve: staticPage('/haushalt/') },
  { name: 'Haushaltsperiode 2025/2026', site: 'portal', resolve: staticPage('/haushalt/2025-2026/') },
  { name: 'Haushaltsperiode mit Datenbestand', site: 'portal', resolve: (request) => budgetSnapshotPage(request, 'start') },
  { name: 'Gesamtplan einer Haushaltsperiode', site: 'portal', resolve: (request) => budgetSnapshotPage(request, 'gesamtplan') },
  { name: 'Haushaltskapitel mit Titeln', site: 'portal', resolve: (request) => budgetSnapshotPage(request, 'kapitel') },
  { name: 'Einzelplanübersicht einer Haushaltsperiode', site: 'portal', resolve: (request) => budgetSnapshotPage(request, 'einzelplaene') },
  { name: 'Einzelplan einer Haushaltsperiode', site: 'portal', resolve: (request) => budgetSnapshotPage(request, 'einzelplan') },
  { name: 'Vorhaben einer Haushaltsperiode', site: 'portal', resolve: (request) => budgetSnapshotPage(request, 'projekte') },
  { name: 'Vorhabenseite', site: 'portal', resolve: (request) => budgetSnapshotPage(request, 'projekt') },
  { name: 'Personal einer Haushaltsperiode', site: 'portal', resolve: (request) => budgetSnapshotPage(request, 'personal') },
  { name: 'Finanzierung einer Haushaltsperiode', site: 'portal', resolve: (request) => budgetSnapshotPage(request, 'finanzierung') },
  { name: 'Rücklagen und Fonds einer Haushaltsperiode', site: 'portal', resolve: (request) => budgetSnapshotPage(request, 'ruecklagen') },
  { name: 'Finanzplanung einer Haushaltsperiode', site: 'portal', resolve: (request) => budgetSnapshotPage(request, 'finanzplanung') },
  { name: 'Downloads einer Haushaltsperiode', site: 'portal', resolve: (request) => budgetSnapshotPage(request, 'downloads') },
  { name: 'Haushaltssuche mit Treffern', site: 'portal', resolve: (request) => budgetSnapshotPage(request, 'suche') },
  { name: 'Sondervermögen und Fonds', site: 'portal', resolve: staticPage('/haushalt/sondervermoegen/') },
  { name: 'Themenseite', site: 'portal', resolve: (request) => firstLink(request, '/themen/', /href="\/themen\/[a-z0-9-]+\/"/u) },
  {
    name: 'Themenseite mit Fördervergleich', site: 'portal', resolve: async () => {
      const topic = (await loadTopics()).find((entry) => entry.modules.some((module) => module.type === 'funding'));
      if (!topic) throw new Error('Kein Thema mit Förderverfahren gefunden.');
      return '/themen/' + topic.slug + '/';
    },
  },
  { name: 'Kreisreform', site: 'portal', resolve: staticPage('/kreisreform/') },
  { name: 'Portalsuche', site: 'portal', resolve: staticPage('/suche/') },
  { name: 'Barrierefreiheitserklärung', site: 'portal', resolve: staticPage('/service/barrierefreiheit/') },
  { name: 'Rechtsbrücke', site: 'portal', resolve: staticPage('/recht/') },
  { name: 'OstRecht-Startseite', site: 'law', resolve: lawPage('/') },
  { name: 'Normseite (übernommen, ostdeutsch geändert)', site: 'law', resolve: async (request) => lawUrl((await currentNormOfOrigin(request, 'inherited-amended')).currentUrl) },
  { name: 'Normseite (ostdeutsch neu geschaffen)', site: 'law', resolve: async (request) => lawUrl((await currentNormOfOrigin(request, 'ostdeutsch-original')).currentUrl) },
  { name: 'Fassungsvergleich', site: 'law', resolve: async (request) => { const norm = await multiVersionNorm(request); return lawUrl(`/norm/${norm.slug}/vergleich/?von=${norm.historical.versionId}&bis=${norm.current.versionId}`); } },
  { name: 'Fassungen und Änderungen', site: 'law', resolve: async (request) => lawUrl(`/norm/${(await multiVersionNorm(request)).slug}/history/`) },
  { name: 'Historische Fassung', site: 'law', resolve: async (request) => lawUrl((await multiVersionNorm(request)).historical.url) },
  { name: 'Bekanntmachung', site: 'law', resolve: async (request) => { const [notice] = (await currentDocuments(request)).filter((document) => document.type === 'bekanntmachung'); expect(notice, 'geltende Bekanntmachung').toBeTruthy(); return lawUrl(notice.currentUrl); } },
  { name: 'Rechtssuche', site: 'law', resolve: lawPage('/suche/') },
  { name: 'Stellenarchiv', site: 'portal', resolve: staticPage('/service/karriere/#stellenarchiv') },
  { name: 'Rechtssuche mit Treffern', site: 'law', resolve: searchWithHits },
  { name: 'Stichwortregister', site: 'law', resolve: lawPage('/a-z/stichwortregister/?buchstabe=S') },
  { name: 'Abkürzungen und Kurztitel', site: 'law', resolve: lawPage('/a-z/abkuerzungen/?buchstabe=A') },
  { name: 'Vorschriftendaten', site: 'law', resolve: async (request) => lawUrl(`/norm/${(await multiVersionNorm(request)).slug}/daten/`) },
  { name: 'Rechtsbeziehungen', site: 'law', resolve: async (request) => {
    const slug = process.env.OSTRECHT_D1_FIXTURE ? fixtureRole('portal-relations') : (await multiVersionNorm(request)).slug;
    return lawUrl(`/norm/${slug}/beziehungen/`);
  } },
  { name: 'Historische Vorschriftendaten', site: 'law', resolve: async (request) => lawUrl(`${(await multiVersionNorm(request)).historical.url}daten/`) },
  { name: 'A–Z mit Herkunftsfilter', site: 'law', resolve: lawPage('/a-z/?buchstabe=G&herkunft=inherited-unchanged') },
  { name: 'Förderrichtlinien', site: 'law', resolve: lawPage('/foerderrichtlinien/') },
  { name: 'Verkündungen (Einträge)', site: 'law', resolve: lawPage('/verkuendungen/?ansicht=eintraege') },
  { name: 'Sachgebiet', site: 'law', resolve: async (request) => lawUrl(await firstLink(request, lawUrl('/sachgebiete/'), /href="\/sachgebiete\/[a-z0-9-]+\/"/u)) },
  { name: 'Verkündung', site: 'law', resolve: async (request) => { const index = await publicationIndex(request); expect(index.latestPublication).toBeTruthy(); return lawUrl(`/verkuendungen/${index.latestPublication!.slug}/`); } },
  { name: 'Hilfe', site: 'law', resolve: lawPage('/hilfe/') },
  { name: 'Fehlerseite', site: 'law', resolve: lawPage('/gibt-es-nicht/') },
];

const focusTargets: AuditTarget[] = [
  { name: 'Startseite', site: 'portal', resolve: staticPage('/') },
  { name: 'Kabinett', site: 'portal', resolve: staticPage('/staatsregierung/kabinett/') },
  { name: 'Portalsuche mit Treffern', site: 'portal', resolve: staticPage('/suche/?q=Gesetz') },
  { name: 'OstRecht-Startseite', site: 'law', resolve: lawPage('/') },
  { name: 'Normseite', site: 'law', resolve: async (request) => lawUrl((await currentDocuments(request, '&type=gesetz'))[0].currentUrl) },
  { name: 'Rechtssuche mit Treffern', site: 'law', resolve: searchWithHits },
];

const selected = (targets: AuditTarget[]) => targets.filter((target) => selectedSiteTargets.includes(target.site));

async function openTarget(page: Page, request: APIRequestContext, target: AuditTarget): Promise<string> {
  const url = await target.resolve(request);
  test.skip(url === '', `${target.name}: in diesem Build nicht vorhanden`);
  await page.route('**://*.tile.openstreetmap.org/**', (route) => route.abort());
  await page.route('**://www.googletagmanager.com/**', (route) => route.abort());
  await withWorkerRecovery(request, () => page.goto(url));
  // Suchseiten laden Kandidaten und Treffer nach dem Seitenaufbau: erst der fertige Stand wird
  // geprüft, und keine laufende Antwort wird beim Schließen der Seite abgebrochen.
  if (url.includes('/suche/')) {
    const status = page.locator('[data-search-summary], [data-portal-search-status], [data-haushalt-suche-status]').first();
    await expect(status).not.toContainText(/werden geladen/u, { timeout: 30_000 });
    await expect(status).toContainText(/Treffer|Geben Sie einen Begriff ein/u, { timeout: 30_000 });
  }
  return url;
}

for (const target of selected(auditTargets)) {
  test(`Accessibility-Smoke-Test: ${target.name}`, async ({ page, request }) => {
    const url = await openTarget(page, request, target);
    // Übergänge aus: geprüft wird der Endzustand. Die Werkzeuge einer Normeinheit blenden über
    // 120 ms auf; trifft axe ein Zwischenbild, misst es den halb durchsichtigen Text gegen die
    // Fläche und meldet einen Kontrast, den niemand zu sehen bekommt (wie im Fokustest unten).
    await page.addStyleTag({ content: '*, *::before, *::after { transition: none !important; animation: none !important; }' });
    // Genau ein <main> je Seite: Hilfstechnik braucht einen eindeutigen Hauptbereich.
    expect(await page.locator('main').count(), `${url}: genau ein main`).toBe(1);
    // Auch ohne benachbarten Querverweis müssen die Absatznummern gut zu treffen sein.
    if (target.site === 'law') {
      const zuKlein = await page.locator('a.norm-abs__addr:visible').evaluateAll((links) =>
        links.filter((link) => link.getBoundingClientRect().height < 24).map((link) => link.getAttribute('href')));
      expect(zuKlein, `${url}: Absatzlinks unter 24 px`).toEqual([]);
      // Auch bei umbrochenen Fundstellen muss der volle Link anklickbar bleiben.
      const overlap = await page.locator('.norm-page-header__line a:visible').evaluateAll((links) => {
        const rects = links.map((link) => link.getBoundingClientRect());
        return rects.some((a, i) => rects.slice(i + 1).some((b) =>
          a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom));
      });
      expect(overlap, `${url}: überlappende Links im Vorschriftenkopf`).toBe(false);
    }
    const results = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
      .analyze();
    expect(results.violations, url).toEqual([]);
  });
}

/**
 * Überschriftenfolge im Vorschriftentext (Befund E7): Safari mit VoiceOver und Firefox geben
 * Überschriften innerhalb eines `summary` nicht als Überschrift aus. Der Normtext muss seine
 * Einheiten deshalb als echte Überschriften anbieten, mit dem Aufklappschalter daneben.
 */
const lawA11yTest = selectedSiteTargets.includes('law') ? test : test.skip;

lawA11yTest('Zum Seitenanfang ist im gescrollten Zustand zugänglich', async ({ page, request }) => {
  await page.goto(lawUrl((await multiVersionNorm(request)).current.currentUrl));
  const consent = page.locator('[data-analytics-consent-reject]');
  if (await consent.isVisible()) await consent.click();
  await page.locator('.norm-document').evaluate((element) => { (element as HTMLElement).style.minHeight = '5000px'; });
  // Ab zwei Bildschirmhöhen erscheint der Knopf. An einer Einheit ausrichten,
  // damit das Amtsband bei der Messung keine Werkzeugzeile anschneidet.
  await page.evaluate(() => {
    const threshold = 2 * window.innerHeight + 200;
    const unit = Array.from(document.querySelectorAll<HTMLElement>('[data-norm-unit][id]'))
      .find((el) => window.scrollY + el.getBoundingClientRect().top >= threshold);
    if (unit) unit.scrollIntoView({ block: 'start', behavior: 'instant' });
    else window.scrollTo({ top: threshold, behavior: 'instant' });
  });
  const button = page.getByRole('button', { name: 'Zum Seitenanfang', exact: true });
  await expect(button).toBeVisible();
  await button.focus();
  await expect(button).toBeFocused();
  const size = await button.boundingBox();
  expect(size!.width).toBeGreaterThanOrEqual(44);
  expect(size!.height).toBeGreaterThanOrEqual(44);
  const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze();
  expect(results.violations).toEqual([]);
});

lawA11yTest('Der geöffnete Verlauf einer Einheit ist zugänglich', async ({ page, request }) => {
  await page.goto(lawUrl((await currentNormOfOrigin(request, 'inherited-amended')).currentUrl));
  const consent = page.locator('[data-analytics-consent-reject]');
  if (await consent.isVisible()) await consent.click();
  const details = page.locator('[data-unit-history]').first();
  await expect(details).toHaveCount(1);
  await details.locator('summary').click();
  await expect(details.locator('.norm-unit__history-list li').first()).toBeVisible();
  // Nur so weit scrollen, wie es der offene Verlauf erfordert. Zentrieren
  // kann die Quellenlinks der vorigen Einheit genau unter das Amtsband schieben.
  await details.evaluate((element) => element.scrollIntoView({ block: 'nearest', behavior: 'instant' }));
  await expect(details.locator('.norm-unit__history-list li').first()).toBeInViewport();
  await page.addStyleTag({ content: '*, *::before, *::after { transition: none !important; animation: none !important; }' });
  const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze();
  expect(results.violations).toEqual([]);
});

lawA11yTest('Der verdichtete Normkopf auf dem Smartphone ist zugänglich', async ({ page, request }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(lawUrl((await multiVersionNorm(request, { withUnits: true })).current.currentUrl));
  const consent = page.locator('[data-analytics-consent-reject]');
  if (await consent.isVisible()) await consent.click();
  await page.locator('.norm-document').evaluate((element) => { (element as HTMLElement).style.paddingBottom = '2000px'; });
  const unit = page.locator('[data-norm-unit][id]').last();
  await unit.evaluate((element) => window.scrollTo({ top: window.scrollY + element.getBoundingClientRect().top - window.innerHeight * 0.12 - 4, behavior: 'instant' }));
  const miniHead = page.locator('[data-norm-mini-head]');
  await expect(miniHead).toBeVisible();
  await page.addStyleTag({ content: '*, *::before, *::after { transition: none !important; animation: none !important; }' });
  const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze();
  expect(results.violations).toEqual([]);
});

lawA11yTest('Normtext gibt seine Einheiten als Überschriften aus, nicht in einem Aufklappzeichen', async ({ page, request }) => {
  for (const url of [
    lawUrl((await currentStructuredNormOfOrigin(request, 'ostdeutsch-original')).currentUrl),
    lawUrl((await multiVersionNorm(request, { withUnits: true })).historical.url),
  ]) {
    await withWorkerRecovery(request, () => page.goto(url));
    const text = page.locator('#normtext');
    await expect(text, url).toBeVisible();

    // Keine Überschrift steckt in einem summary; die Abschnittsüberschrift bleibt die erste.
    await expect(text.locator('summary h1, summary h2, summary h3, summary h4, summary h5, summary h6'), url).toHaveCount(0);
    const levels = await text.locator('h2, h3, h4, h5, h6').evaluateAll((elements) =>
      elements.map((element) => Number.parseInt(element.tagName.slice(1), 10)));
    expect(levels[0], url).toBe(2);
    for (let index = 1; index < levels.length; index += 1) {
      expect(levels[index] - levels[index - 1], `${url}: Überschriftensprung an Stelle ${index}`).toBeLessThanOrEqual(1);
    }

    const units = text.locator('.norm-unit[data-norm-unit]');
    const unitCount = await units.count();
    expect(unitCount, url).toBeGreaterThan(0);
    // Jede Einheit trägt genau eine echte Überschrift (h3 oder tiefer) und nennt sie als ihren
    // Namen; daneben stehen nur die Werkzeuge „Link“ und „Drucken“ – keine Ein- oder Ausklappfunktion
    // (Richtung E: der Rechtstext bleibt ein kontinuierlich lesbares Dokument).
    const unitHeadings = await units.evaluateAll((elements) => elements.map((element) => {
      const heading = element.querySelector(':scope > .norm-unit__head > h3, :scope > .norm-unit__head > h4, :scope > .norm-unit__head > h5, :scope > .norm-unit__head > h6');
      return {
        level: heading ? Number.parseInt(heading.tagName.slice(1), 10) : 0,
        headingId: heading?.id ?? null,
        labelledby: element.getAttribute('aria-labelledby'),
        toggles: element.querySelectorAll('[aria-expanded]').length,
        bodyId: element.querySelector(':scope > .norm-unit__body')?.id ?? null,
      };
    }));
    for (const unit of unitHeadings) {
      expect(unit.level, url).toBeGreaterThanOrEqual(3);
      expect(unit.headingId, url).toBe(unit.labelledby);
      expect(unit.toggles, url).toBe(0);
      expect(unit.bodyId, url).toBeTruthy();
    }
    expect(await text.getByRole('heading').count(), url).toBeGreaterThanOrEqual(unitCount);
  }
});

// Fokusindikator (Befund A3): Auf sechs repräsentativen Seiten beider Portale wird jedes
// fokussierbare Element angefahren und sein Indikator – Umriss (outline-color/-width/-offset) und
// Schein (box-shadow) – gegen die Fläche gerechnet, auf der er tatsächlich liegt: der Umriss läuft
// außerhalb der Box, also auf dem nächsten gemalten Vorfahren bzw. Nachbarn im Band zwischen Rahmen
// und Umriss (oder auf dem Schein, wenn dieser das Band abdeckt). Läuft er über mehrere Flächen,
// gilt die schlechteste. Unter 3 : 1 schlägt der Test mit Selektor und Messwert fehl.
interface FocusFinding {
  element: string;
  contrast: number;
  surface: string;
  indicator: string;
}
interface FocusReport {
  checked: number;
  withoutFocusVisible: number;
  violations: FocusFinding[];
  /** Elemente mit sichtbarem, aber zu schmalem Umriss (unter 3 px). */
  thin: string[];
}

const focusPages = [
  ...(selectedSiteTargets.includes('portal') ? ['/', '/staatsregierung/kabinett/', '/suche/?q=Gesetz'] : []),
  // Verfassung und Suche mit mehreren Treffern aus den Rollen des Testfixtures (keine realen Normen).
  ...(selectedSiteTargets.includes('law') ? [lawUrl('/'), lawUrl(`/norm/${fixtureRole('constitution')}/`), lawUrl(`/suche/?q=${encodeURIComponent(fixtureSearchWord('multi-hit'))}`)] : []),
];

function measureFocusIndicators(): FocusReport {
  type Rgba = { r: number; g: number; b: number; a: number };
  const parseColor = (value: string | null): Rgba | null => {
    const match = value?.match(/rgba?\(([^)]+)\)/u);
    if (!match) return null;
    const parts = match[1].split(',').map((part) => Number.parseFloat(part));
    return { r: parts[0], g: parts[1], b: parts[2], a: parts[3] === undefined || Number.isNaN(parts[3]) ? 1 : parts[3] };
  };
  const luminance = ({ r, g, b }: Rgba): number => {
    const channel = (c: number) => { const v = c / 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
    return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
  };
  const contrast = (a: Rgba, b: Rgba): number => {
    const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x);
    return Math.round(((light + 0.05) / (dark + 0.05)) * 100) / 100;
  };
  const blend = (fg: Rgba, bg: Rgba): Rgba => fg.a >= 1 ? fg : { r: fg.r * fg.a + bg.r * (1 - fg.a), g: fg.g * fg.a + bg.g * (1 - fg.a), b: fg.b * fg.a + bg.b * (1 - fg.a), a: 1 };
  const white: Rgba = { r: 255, g: 255, b: 255, a: 1 };
  const describe = (el: Element): string => {
    const classes = typeof el.className === 'string' && el.className ? `.${el.className.trim().split(/\s+/u).slice(0, 2).join('.')}` : '';
    const label = (el.getAttribute('aria-label') || el.textContent || (el as HTMLInputElement).value || '').trim().replace(/\s+/gu, ' ').slice(0, 40);
    return `${el.tagName.toLowerCase()}${el.id ? `#${el.id}` : ''}${classes}${label ? ` „${label}“` : ''}`;
  };
  // Gemalte Fläche an einem Punkt: oberstes Element mit deckender Farbe oder Verlauf, das nicht
  // zum fokussierten Element gehört; halbtransparente Flächen werden auf die nächste gemischt.
  const surfacesAt = (x: number, y: number, self: Element): { colors: Rgba[]; source: Element } | null => {
    if (x < 0 || y < 0 || x > window.innerWidth || y > window.innerHeight) return null;
    let layered: Rgba | null = null;
    for (const el of document.elementsFromPoint(x, y)) {
      if (el === self || self.contains(el)) continue;
      const style = getComputedStyle(el);
      if (style.backgroundImage.includes('gradient')) {
        const stops = (style.backgroundImage.match(/rgba?\([^)]+\)/gu) ?? []).map(parseColor).filter((c): c is Rgba => Boolean(c));
        if (stops.length) return { colors: stops.map((stop) => (layered ? blend(layered, stop) : blend(stop, white))), source: el };
      }
      const color = parseColor(style.backgroundColor);
      if (color && color.a > 0) {
        if (color.a >= 0.99) return { colors: [layered ? blend(layered, color) : color], source: el };
        layered = layered ? { ...blend(layered, color), a: 1 } : color;
      }
    }
    return { colors: [layered ? blend(layered, white) : white], source: document.documentElement };
  };
  const parseHalo = (value: string): { color: Rgba; spread: number } | null => {
    const pattern = /(rgba?\([^)]*\))\s+(-?[\d.]+)px\s+(-?[\d.]+)px\s+(-?[\d.]+)px(?:\s+(-?[\d.]+)px)?(\s+inset)?/gu;
    for (const match of value.matchAll(pattern)) {
      const color = parseColor(match[1]);
      const blur = Number.parseFloat(match[4]);
      const spread = Number.parseFloat(match[5] ?? '0');
      if (color && color.a > 0 && spread > 0 && blur === 0 && !match[6]) return { color, spread };
    }
    return null;
  };
  const report: FocusReport = { checked: 0, withoutFocusVisible: 0, violations: [], thin: [] };
  const focusables = Array.from(document.querySelectorAll<HTMLElement>('a[href], button, input, select, textarea, summary, [tabindex]'))
    .filter((el) => !el.matches('[disabled], [tabindex="-1"], input[type="hidden"]') && el.getClientRects().length > 0);
  for (const el of focusables) {
    el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
    el.focus({ preventScroll: true });
    if (document.activeElement !== el) continue;
    if (!el.matches(':focus-visible')) { report.withoutFocusVisible += 1; continue; }
    const style = getComputedStyle(el);
    const rect = el.getBoundingClientRect();
    const width = Number.parseFloat(style.outlineWidth) || 0;
    const offset = Number.parseFloat(style.outlineOffset) || 0;
    const outline = style.outlineStyle !== 'none' && width > 0 ? parseColor(style.outlineColor) : null;
    // Sichtbare Stärke (WCAG 2.4.13, Befund A3): mindestens 3 px Umriss; ein Schein zählt nicht.
    if (outline && width < 3) report.thin.push(`${describe(el)}: Umriss ${style.outlineWidth}`);
    const halo = parseHalo(style.boxShadow);
    const centerX = rect.left + rect.width / 2;
    const centerY = rect.top + rect.height / 2;
    // Bei innen liegendem Umriss (negativer Versatz) ist die eigene Fläche die Bezugsfläche.
    const distance = offset + width / 2;
    const ring = (d: number): Array<[number, number]> => (d < 0
      ? [[rect.left - d, centerY], [rect.right + d, centerY], [centerX, rect.top - d], [centerX, rect.bottom + d]]
      : [[rect.left - d, centerY], [rect.right + d, centerY], [centerX, rect.top - d], [centerX, rect.bottom + d]]);
    const samples: Array<{ value: number; surface: string }> = [];
    if (outline) {
      for (const [x, y] of ring(distance)) {
        const stack = distance < 0 ? document.elementsFromPoint(x, y) : null;
        const found = distance < 0
          ? (() => { const own = parseColor(style.backgroundColor); return own && own.a >= 0.99 ? { colors: [own], source: el } : surfacesAt(x, y, el); })()
          : surfacesAt(x, y, el);
        void stack;
        if (!found) continue;
        for (const background of found.colors) {
          const base = halo && halo.spread >= offset + width ? blend(halo.color, background) : background;
          samples.push({ value: contrast(blend(outline, base), base), surface: describe(found.source) });
        }
      }
    }
    let haloContrast = 0;
    if (halo) {
      const values: number[] = [];
      for (const [x, y] of ring(halo.spread + 1)) {
        const found = surfacesAt(x, y, el);
        if (found) for (const background of found.colors) values.push(contrast(blend(halo.color, background), background));
      }
      if (values.length) haloContrast = Math.min(...values);
    }
    if (samples.length === 0 && !halo) continue; // kein Messpunkt im Sichtbereich
    report.checked += 1;
    const worst = samples.sort((a, b) => a.value - b.value)[0];
    const best = Math.max(worst?.value ?? 0, haloContrast);
    if (best < 3) {
      report.violations.push({
        element: describe(el),
        contrast: best,
        surface: worst?.surface ?? 'unbekannt',
        indicator: outline ? `Umriss ${style.outlineWidth} ${style.outlineColor} Versatz ${style.outlineOffset}${halo ? ` · Schein ${haloContrast}:1` : ''}` : 'kein Umriss',
      });
    }
  }
  return report;
}

for (const target of selected(focusTargets)) {
  test(`Fokusindikator hebt sich von seiner Bezugsfläche ab: ${target.name}`, async ({ page, request }) => {
    await page.addInitScript(() => {
      window.localStorage.setItem('ostrecht-portal-analytics-consent', 'rejected');
    });
    const url = await openTarget(page, request, target);
    // Übergänge aus: gemessen wird der Endzustand des Indikators, nicht ein Zwischenbild der Animation.
    await page.addStyleTag({ content: '*, *::before, *::after { transition: none !important; animation: none !important; }' });
    await page.keyboard.press('Tab'); // Tastaturmodus: :focus-visible gilt dann auch für Skriptfokus
    const report = await page.evaluate(measureFocusIndicators);
    expect(report.checked, `${url}: zu wenige fokussierbare Elemente gemessen`).toBeGreaterThan(10);
    expect(report.withoutFocusVisible, `${url}: Elemente ohne :focus-visible`).toBe(0);
    const message = report.violations.map((v) => `${v.element}: ${v.contrast}:1 gegen ${v.surface} (${v.indicator})`).join('\n');
    expect(report.violations, `${url}: Fokusindikator unter 3:1\n${message}`).toEqual([]);
    expect(report.thin, `${url}: Fokusumriss schmaler als 3 px\n${report.thin.join('\n')}`).toEqual([]);
  });
}

/**
 * Zielgröße (WCAG 2.5.8, Befund F7): Ein Link, der allein in einer Liste oder einer
 * Definitionsliste steht, ist ein Zeigerziel und muss mindestens 24 Pixel hoch sein. Links im
 * Fließtext sind davon ausgenommen; ausgenommen ist außerdem der Sprunglink, der erst bei
 * Tastaturfokus sichtbar wird.
 */
const targetSizeTargets: AuditTarget[] = [
  { name: 'Fassungen und Änderungen', site: 'law', resolve: async (request) => lawUrl(`/norm/${(await multiVersionNorm(request)).slug}/history/`) },
  { name: 'Verkündung', site: 'law', resolve: async (request) => { const index = await publicationIndex(request); expect(index.latestPublication).toBeTruthy(); return lawUrl(`/verkuendungen/${index.latestPublication!.slug}/`); } },
  { name: 'Verkündungen (Einträge)', site: 'law', resolve: lawPage('/verkuendungen/?ansicht=eintraege') },
  { name: 'Rechtssuche mit Treffern', site: 'law', resolve: searchWithHits },
];

for (const target of selected(targetSizeTargets)) {
  test(`Alleinstehende Links sind mindestens 24 px hoch: ${target.name}`, async ({ page, request }) => {
    const url = await openTarget(page, request, target);
    if (target.name === 'Rechtssuche mit Treffern') {
      await page.locator('.search-hit').first().waitFor();
    }
    const small = await page.evaluate(() => {
      const label = (el: Element): string => {
        const classes = typeof el.className === 'string' && el.className ? `.${el.className.trim().split(/\s+/u).slice(0, 2).join('.')}` : '';
        return `a${classes} „${(el.textContent ?? '').trim().replace(/\s+/gu, ' ').slice(0, 40)}“`;
      };
      // Fließtext-Ausnahme (WCAG 2.5.8): der Link steht in einem Satz. Das ist der Fall, wenn sein
      // Elternknoten neben ihm eigenen Text trägt oder wenn er in einem Absatz mit weiterem Text steht.
      const insideSentence = (el: Element): boolean => {
        const parent = el.parentElement;
        if (parent && [...parent.childNodes].some((node) => node.nodeType === Node.TEXT_NODE && (node.textContent ?? '').trim().length > 0)) return true;
        const paragraph = el.closest('p');
        if (!paragraph) return false;
        const rest = (paragraph.textContent ?? '').replace(el.textContent ?? '', '').replace(/[\s·:,;–—]/gu, '');
        return rest.length > 0;
      };
      return [...document.querySelectorAll('a[href]')]
        .filter((el) => el.getClientRects().length > 0 && !el.closest('.skip-link') && !el.classList.contains('skip-link'))
        .filter((el) => !insideSentence(el))
        .filter((el) => el.getBoundingClientRect().height < 24)
        .map((el) => `${label(el)}: ${Math.round(el.getBoundingClientRect().height * 10) / 10} px`);
    });
    expect(small, `${url}: Zeigerziele unter 24 px\n${small.join('\n')}`).toEqual([]);
  });
}
