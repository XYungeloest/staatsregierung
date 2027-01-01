import { expect, test, type Page } from '@playwright/test';
import { getNormTitleBlock } from '../../packages/shared/src/lib/norms/display.ts';
import { loadTopics } from '../../packages/shared/src/lib/portal/norm-portal-content.ts';
import {
  currentDocuments,
  editorialReferenceDate,
  lawUrl,
  publicationIndex,
  searchApi,
  searchWordOf,
  suggestions,
  type ApiDocument,
} from '../helpers/law-runtime.ts';
import { currentSuggestion, currentSearchWord, searchSettled } from '../helpers/browser.ts';

test('starke Änderungsvorschriften-Titel bleiben ohne Volltextfilter auffindbar', async ({ page, request }) => {
  const payload = await searchApi(request, '?versionScope=current&includeAmendments=1');
  const amendment = payload.hits.find((hit) => hit.isAmendment && hit.versionKind === 'current');
  expect(amendment, 'geltende Änderungsvorschrift im Bestand').toBeTruthy();
  await page.goto(lawUrl(`/suche/?q=${encodeURIComponent(amendment!.title)}`));
  await searchSettled(page);
  await expect(page.locator('[data-search-filter="includeAmendments"]')).not.toBeChecked();
  await expect(page).not.toHaveURL(/includeAmendments=1/u);
  // Das Hauptsuchfeld bietet Vorschläge, sobald es mit mindestens zwei Zeichen den Fokus erhält;
  // Escape schließt die Liste, die Trefferliste bleibt.
  const mainQuery = page.locator('[data-search-query]');
  await mainQuery.focus();
  await expect(page.getByRole('listbox', { name: 'Vorschlagsliste für Normen' })).toBeVisible();
  await mainQuery.press('Escape');
  await expect(page.getByRole('listbox', { name: 'Vorschlagsliste für Normen' })).toHaveCount(0);
  await expect(page.locator('[data-search-results] .search-hit__title', { hasText: amendment!.title }).first()).toBeVisible();
});

test('Die Kopfsuche schlägt Normen vor und übergibt die Anfrage', async ({ page, request }) => {
  const suggestion = await currentSuggestion(request, { match: (entry) => Boolean(entry.abbr) && /^[A-Za-zÄÖÜäöü]{4,}$/u.test(entry.abbr) });
  expect(suggestion, 'Vorschlag mit Abkürzung').toBeTruthy();
  const [startNorm] = await currentDocuments(request, '&type=gesetz');
  await page.goto(lawUrl(startNorm.currentUrl));
  const search = page.locator('.law-header-search--compact');
  await expect(search).toBeVisible();
  const input = search.locator('input[name="q"]');
  await input.fill(suggestion!.abbr);
  const listbox = page.getByRole('listbox', { name: 'Vorschlagsliste für Normen' });
  await expect(listbox).toBeVisible();
  await expect(listbox.getByRole('option').filter({ hasText: suggestion!.abbr }).first()).toBeVisible();
  await input.press('Escape');
  const word = searchWordOf(suggestion!.title);
  await input.fill(word);
  await Promise.all([
    page.waitForURL(new RegExp(`/suche/\\?q=${encodeURIComponent(word)}`, 'u')),
    search.getByRole('button', { name: 'Suchen' }).click(),
  ]);
  await searchSettled(page);
  await expect(page.locator('[data-search-results]')).toContainText(new RegExp(word, 'iu'));
});

test('Rechtssuche unterstützt Fassungsarten, mehrere Normtypen, Platzhalter und URL-Zustand', { tag: '@suche' }, async ({ page, request }) => {
  const suggestion = await currentSuggestion(request, { query: '&type=gesetz' });
  expect(suggestion).toBeTruthy();
  const word = searchWordOf(suggestion!.title);
  await page.goto(lawUrl(`/suche/?q=${encodeURIComponent(`${word.slice(0, Math.max(5, word.length - 2))}*`)}&type=gesetz&type=verordnung`));
  await searchSettled(page);
  await expect(page.locator('input[name="type"]:checked')).toHaveCount(2);

  // Der Fassungsbereich gehört zur erweiterten Suche (P2b): der Aufklappbereich wird wie von einer
  // Leserin geöffnet, die Auswahl bleibt dasselbe Steuerelement mit demselben Parameter.
  await page.locator('[data-search-advanced] > summary').click();
  await page.locator('select[name="versionScope"]').selectOption('historical');
  await expect(page).toHaveURL(/versionScope=historical/u);
  await expect(page.locator('[data-search-summary]')).toContainText(/Treffer|Keine Treffer/u);

  await page.locator('select[name="versionScope"]').selectOption('current');
  await page.locator('[data-search-query]').fill(word);
  await expect.poll(() => page.locator('[data-search-results] .search-result-group').count()).toBeGreaterThan(0);
  await expect(page.locator('[data-search-results]')).toContainText(new RegExp(word, 'iu'));
});

test('Rechtssuche wählt die Sortierung kontextabhängig und bewahrt eine ausdrückliche Auswahl', async ({ page, request }) => {
  await page.goto(lawUrl('/suche/'));
  await searchSettled(page);
  await expect(page.locator('select[name="sort"]')).toHaveValue('activity');
  await expect(page).not.toHaveURL(/sort=/u);
  // Ohne Suchbegriff: jüngstes Rechtsereignis zuerst – die Kandidaten kommen bereits in dieser
  // Reihenfolge aus D1; der erste Treffer ist die Norm mit dem jüngsten Rechtsereignis.
  await expect(page.locator('[data-search-summary]')).toContainText('jüngster Rechtsänderung');
  const browse = await currentDocuments(request);
  const browseDates = browse.map((entry) => entry.lastChangeDate ?? '');
  expect(browseDates.length).toBeGreaterThan(5);
  expect(browseDates.every((date, index) => index === 0 || browseDates[index - 1] >= date)).toBeTruthy();
  // Eine Klammerabkürzung kann getrennt vom Titel in der Kennzeichnung stehen.
  const firstHit = page.locator('[data-search-results] .search-hit__title h3 a').first();
  await expect(firstHit).toHaveAttribute('href', browse[0].url);
  await expect(firstHit).toHaveText(getNormTitleBlock(browse[0]).heading);

  // Filter ohne Suchbegriff: innerhalb des Filters ebenfalls jüngstes Rechtsereignis zuerst.
  await page.goto(lawUrl('/suche/?type=gesetz'));
  await searchSettled(page);
  await expect(page.locator('select[name="sort"]')).toHaveValue('activity');
  await expect(page.locator('[data-search-summary]')).toContainText('jüngster Rechtsänderung');
  const filtered = await currentDocuments(request, '&type=gesetz');
  const firstType = filtered[0].isAmendment ? filtered[0].typeLabel : 'Stammgesetz';
  await expect(page.locator('[data-search-results] .search-hit .search-hit__ident').first()).toContainText(firstType);
  const filteredDates = filtered.map((entry) => entry.lastChangeDate ?? '');
  expect(filtered.every((entry) => entry.type === 'gesetz')).toBeTruthy();
  expect(filteredDates.every((date, index) => index === 0 || filteredDates[index - 1] >= date)).toBeTruthy();

  const word = await currentSearchWord(request);
  await page.goto(lawUrl(`/suche/?q=${encodeURIComponent(word)}`));
  await searchSettled(page);
  await expect(page.locator('select[name="sort"]')).toHaveValue('relevance');
  await expect(page).not.toHaveURL(/sort=/u);
  await expect(page.locator('[data-search-results] .search-hit').first()).toContainText(new RegExp(word, 'iu'));

  await page.locator('select[name="sort"]').selectOption('publication');
  await expect(page).toHaveURL(/sort=publication/u);
  await expect(page.locator('select[name="sort"]')).toHaveValue('publication');
  const heading = page.getByRole('heading', { level: 1, name: 'Suche im Landesrecht' });
  await expect(heading).toBeVisible();
  // Genau eine öffentliche Option „außer Kraft“, obwohl das Datenmodell zwei Zustände kennt.
  await expect(page.locator('[data-search-facet="status"] + [data-search-facet-label]', { hasText: /^außer Kraft$/u })).toHaveCount(1);
  const merged = page.locator('[data-search-facet="status"][data-search-facet-values]');
  await expect(merged).toHaveCount(1);
  await expect(merged).toHaveAttribute('data-search-facet-values', /repealed|historical/u);
  // Keine leere Facettengruppe: jede gerenderte Gruppe hat mindestens eine Option.
  for (const group of await page.locator('[data-search-facet-group]').all()) {
    expect(await group.locator('input').count(), 'Facettengruppe ohne Option').toBeGreaterThan(0);
  }
  for (const hit of await page.locator('.search-hit').all()) {
    const long = hit.locator('.search-hit__long');
    if (await long.count() === 0) continue;
    const headingText = (await hit.locator('h3').textContent())?.trim() ?? '';
    expect((await long.textContent())?.trim().replace(/\s*\([^()]*\)\s*$/u, '')).not.toBe(headingText);
  }

  // Smartphone: H1 → Suchfeld → Suchbereich → Trefferkopf → Eingrenzen → Liste, als Quelltextfolge.
  await page.setViewportSize({ width: 390, height: 844 });
  const order = await page.evaluate(() => {
    const nodes = ['h1', '[data-search-form] input[name="q"]', 'select[name="scope"]', '[data-search-summary]', '.r-search__filters > summary', '[data-search-results] .search-hit']
      .map((selector) => document.querySelector(selector));
    return nodes.every((node, index) => node && (index === 0 || Boolean(nodes[index - 1]!.compareDocumentPosition(node) & Node.DOCUMENT_POSITION_FOLLOWING)));
  });
  expect(order, 'Reihenfolge der Suchseite auf dem Smartphone').toBe(true);
});

interface CandidatePayload {
  total: number;
  offset: number;
  limit: number;
  hits: ApiDocument[];
}

/** Suchseite laden und die Antwort mitlesen, die die Seite selbst angefordert hat. */
async function loadSearchPage(page: Page, query: string): Promise<CandidatePayload> {
  const [response] = await Promise.all([
    page.waitForResponse((entry) => entry.url().includes('/api/suche.json') && entry.status() === 200),
    page.goto(lawUrl(`/suche/${query}`)),
  ]);
  await expect(page.locator('[data-search-summary]')).toContainText(/Treffer/u);
  return await response.json() as CandidatePayload;
}

interface SearchCounts {
  /** Gesamtzahl aus der Überschrift; die Suche zählt vollständig, eine Untergrenze gibt es nicht. */
  headline: number | null;
  shown: number;
  remaining: number | null;
  moreVisible: boolean;
  summary: string;
}

/** Zahlen der Oberfläche: Überschrift, angezeigte Treffer und Nachladezähler. */
async function readSearchCounts(page: Page): Promise<SearchCounts> {
  const summary = (await page.locator('[data-search-summary]').textContent()) ?? '';
  const shown = await page.locator('[data-search-results] .search-result-group').count();
  const more = page.locator('[data-search-more]');
  const moreVisible = await more.isVisible();
  const moreText = moreVisible ? (await more.textContent()) ?? '' : '';
  const headline = summary.match(/^(\d+) Treffer/u)?.[1];
  const remaining = moreText.match(/\((\d+) verbleibend\)/u)?.[1];
  return {
    headline: headline === undefined ? (/^Keine Treffer/u.test(summary) ? 0 : null) : Number(headline),
    shown,
    remaining: remaining === undefined ? null : Number(remaining),
    moreVisible,
    summary,
  };
}

/** Widerspruchsfreiheit von Überschrift, Nachladezähler und serverseitigem `total`. */
function expectConsistentCounts(counts: SearchCounts, payload: CandidatePayload, label: string): void {
  const where = `${label}: ${counts.summary}`;
  expect(counts.headline, where).toBe(payload.total);
  // Angezeigte und verbleibende Treffer ergeben zusammen die genannte Gesamtzahl.
  expect(counts.shown + (counts.remaining ?? 0), where).toBe(counts.headline);
  // Der Nachladeknopf erscheint genau dann, wenn noch Treffer fehlen.
  expect(counts.moreVisible, where).toBe(counts.shown < (counts.headline ?? 0));
  if (counts.moreVisible) expect(counts.remaining, where).not.toBeNull();
}

test('Trefferzahl, serverseitiges total und Nachladezähler beschreiben dieselbe Ergebnismenge', { tag: '@suche' }, async ({ page, request }) => {
  const referenceDate = editorialReferenceDate();
  // Jede Filterkombination wird vollständig serverseitig ausgedrückt: die Überschrift nennt
  // genau die Zahl, die die Such-API als total liefert – mit und ohne Suchbegriff.
  const issue = (await searchApi(request, '?versionScope=all&includeAmendments=1')).hits.find((entry) => entry.publicationIssue)?.publicationIssue;
  expect(issue, 'Vorschrift mit Ausgabennummer').toBeTruthy();
  const word = await currentSearchWord(request);
  const cases = [
    { label: 'ohne Suchbegriff', query: '' },
    { label: 'Status und Normtyp', query: '?type=gesetz&status=in-force' },
    { label: 'Geltungstag', query: `?geltungstag=${referenceDate}` },
    { label: 'Gültigkeitszeitraum', query: `?validFrom=${referenceDate.slice(0, 4)}-01-01&validTo=${referenceDate.slice(0, 4)}-12-31&versionScope=all` },
    { label: 'Ausgabennummer', query: `?publicationIssue=${issue}&versionScope=all&includeAmendments=1` },
    { label: 'Suchbegriff und Sortierung', query: `?q=${encodeURIComponent(word)}&sort=title` },
  ];

  for (const { label, query } of cases) {
    const payload = await loadSearchPage(page, query);
    const counts = await readSearchCounts(page);
    expectConsistentCounts(counts, payload, label);
  }

  // Nachladen: mehr angezeigt, dieselbe Gesamtzahl, kleinerer Restwert – und die zweite Anfrage
  // holt die nächste Seite über `offset`, statt dieselbe Menge erneut zu laden.
  const paged = await loadSearchPage(page, '?includeAmendments=1&versionScope=all');
  const before = await readSearchCounts(page);
  expectConsistentCounts(before, paged, 'alle Fassungen mit Änderungen');
  if (before.moreVisible) {
    const [next] = await Promise.all([
      page.waitForResponse((entry) => entry.url().includes('/api/suche.json') && entry.status() === 200),
      page.locator('[data-search-more]').click(),
    ]);
    expect(new URL(next.url()).searchParams.get('offset'), 'die zweite Anfrage blättert weiter').toBe(String(before.shown));
    await expect.poll(async () => (await readSearchCounts(page)).shown).toBeGreaterThan(before.shown);
    const after = await readSearchCounts(page);
    expect(after.headline).toBe(paged.total);
    expect(after.shown + (after.remaining ?? 0)).toBe(after.headline);
    expect(after.remaining ?? 0).toBeLessThan(before.remaining ?? 0);
  }
});

test('Die Rechtssuche stellt je Suchzustand genau eine Anfrage', { tag: '@suche' }, async ({ page, request }) => {
  const word = await currentSearchWord(request);
  let requests = 0;
  page.on('request', (entry) => {
    if (entry.url().includes('/api/suche.json')) requests += 1;
  });
  await page.goto(lawUrl(`/suche/?q=${encodeURIComponent(word)}`));
  await searchSettled(page);
  expect(requests, 'ein Seitenaufruf mit Suchbegriff fragt genau einmal').toBe(1);

  // Ein Filterwechsel ist ein neuer Suchzustand: genau eine weitere Anfrage. Das Öffnen der
  // erweiterten Suche ist kein Suchzustand.
  await page.locator('[data-search-advanced] > summary').click();
  await page.locator('select[name="versionScope"]').selectOption('all');
  await searchSettled(page);
  await expect(page).toHaveURL(/versionScope=all/u);
  await expect.poll(() => requests).toBe(2);
  expect(requests).toBe(2);
  const input = page.locator('[data-search-form] input[name="q"]');
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  let calls = 0;
  await page.route('**/api/suche.json*', async (route) => {
    calls += 1;
    await gate;
    await route.continue();
  });
  const nextWord = word.slice(0, -1) + '*';
  const started = page.waitForRequest((req) => req.url().includes('/api/suche.json?') && new URL(req.url()).searchParams.get('q') === nextWord);
  try {
    await input.fill(nextWord);
    await started;
    await input.press('Enter');
  } finally {
    release();
  }
  await searchSettled(page);
  expect(calls).toBe(1);
  await expect(page.locator('.search-hit').first()).toBeVisible();
  expect(requests).toBe(3);
});

test('Fundstellen der Verkündungsblätter werden in der Rechtssuche erkannt', async ({ page, request }) => {
  const payload = await searchApi(request, '?versionScope=all&includeAmendments=1');
  const document = payload.hits.find((entry) => entry.publicationSource && entry.publicationIssue && entry.publication);
  expect(document, 'Vorschrift mit Fundstelle').toBeTruthy();
  const designation = document!.publication;
  const cited = await searchApi(request, `?q=${encodeURIComponent(designation)}`);
  // Die zitierte Ausgabe führt ihre Vorschriften an; die Ausgabe selbst steht als Direkttreffer darüber.
  expect(cited.total, designation).toBeGreaterThan(0);
  expect(cited.hits.some((hit) => hit.slug === document!.slug), designation).toBe(true);
  await page.goto(lawUrl(`/suche/?q=${encodeURIComponent(designation)}`));
  await searchSettled(page);
  await expect(page.locator('[data-search-results] .search-hit').first()).toBeVisible();
  await expect(page.locator('[data-search-results]')).toContainText(new RegExp(designation.replaceAll('.', '\\.'), 'u'));
});

test('Standardsuche findet geltende Vorschriften über Titel und Abkürzung und kennzeichnet ihre Herkunft', { tag: '@bestand' }, async ({ page, request }) => {
  // Bezeichnungen sind im Bestand nicht eindeutig (gleichnamige Änderungsvorschriften, geteilte
  // Kurztitel); geprüft wird die Priorität einer eindeutigen Abkürzung bzw. eines eindeutigen Kurztitels.
  const all = await suggestions(request);
  const count = (values: string[]) => values.reduce((map, value) => map.set(value, (map.get(value) ?? 0) + 1), new Map<string, number>());
  const abbrCounts = count(all.map((entry) => entry.abbr));
  const shortTitleCounts = count(all.map((entry) => entry.shortTitle));
  // Gesucht wird nur nach Vorschriften mit geltender Fassung: die Autovervollständigung führt
  // auch künftig geltende Vorschriften, die die Standardsuche (Fassungsfilter „geltend“) nicht
  // zeigt. Die Eindeutigkeit wird weiter über den gesamten Bestand gezählt.
  const current = await currentDocuments(request);
  const unique = current.filter((entry) => entry.abbr && /^[A-Za-zÄÖÜäöü][\wÄÖÜäöüß-]{3,}$/u.test(entry.abbr) && abbrCounts.get(entry.abbr) === 1 && shortTitleCounts.get(entry.shortTitle) === 1);
  const known = [...unique.filter((entry) => entry.typeLabel === 'Gesetz'), ...unique.filter((entry) => entry.typeLabel !== 'Gesetz')].slice(0, 4);
  expect(known.length).toBeGreaterThan(0);
  const queries = known.flatMap((entry) => [[entry.abbr, entry], [entry.shortTitle, entry]] as const);
  for (const [query, entry] of queries) {
    const payload = await searchApi(request, `?q=${encodeURIComponent(query)}&versionScope=current`);
    expect(payload.hits[0]?.slug, query).toBe(entry.slug);
  }
  // Rangfolge für die ganze Stichprobe, Darstellung exemplarisch für beide Eingabeformen.
  for (const [query, entry] of queries.slice(0, 2)) {
    await page.goto(lawUrl(`/suche/?q=${encodeURIComponent(query)}`));
    await searchSettled(page);
    await expect(page.locator('select[name="versionScope"]'), query).toHaveValue('current');
    const hits = page.locator('[data-search-results] .search-hit');
    await expect(hits.first(), query).toBeVisible();
    await expect(page.locator('[data-search-results] .search-hit .search-hit__title').first(), query).toContainText(entry.title);
    // Die Metazeile nennt Geltung als Marke, die geltende Fassung und – außer bei übernommenem,
    // unverändertem Recht – die Rechtsherkunft als Textangabe.
    const metaLine = hits.first().locator('.search-hit__meta');
    await expect(metaLine.locator('.r-status'), query).toBeVisible();
    await expect(metaLine, query).toContainText(/geltende Fassung seit/u);
    if (entry.origin !== 'inherited-unchanged') await expect(metaLine, `${query} (${entry.origin})`).toContainText(/Ostdeutsch|Übernommen|Herkunft/u);
  }

  // Herkunftsfacet und Kandidaten-API arbeiten mit derselben Herkunftssemantik: der Leerzustand
  // wird für eine Anfrage geprüft, für die die API selbst keine übernommene Norm liefert.
  const originals = (await currentDocuments(request, '&origin=ostdeutsch-original')).filter((entry) => entry.abbr && abbrCounts.get(entry.abbr) === 1);
  expect(originals.length, 'geltende Norm ostdeutscher Herkunft mit eindeutiger Abkürzung').toBeGreaterThan(0);
  const original = originals[0];
  await page.goto(lawUrl(`/suche/?q=${encodeURIComponent(original.abbr)}&versionScope=all`));
  await searchSettled(page);
  await expect(page.locator('[data-search-results] .search-hit .search-hit__meta').first()).toContainText(/geltende Fassung/u);
  await page.goto(lawUrl(`/suche/?q=${encodeURIComponent(original.abbr)}&origin=ostdeutsch-original`));
  await searchSettled(page);
  await expect(page.locator('[data-search-results] .search-hit').first()).toBeVisible();
  // In der Trefferliste steht die Herkunft als Textangabe; die ausführliche Bedeutung trägt sie als Titel.
  await expect(page.locator('[data-search-results] .search-hit .search-hit__meta').first()).toContainText('Ostdeutsch neu geschaffen');
  await expect(page.locator('[data-search-results] .search-hit .search-hit__meta [title]').first()).toHaveAttribute('title', /Freistaat Ostdeutschland geschaffen/u);
  let emptyQuery: string | undefined;
  for (const candidate of originals.slice(0, 5)) {
    if ((await searchApi(request, `?q=${encodeURIComponent(candidate.abbr)}&origin=inherited-unchanged`)).total === 0) {
      emptyQuery = candidate.abbr;
      break;
    }
  }
  if (emptyQuery) {
    await page.goto(lawUrl(`/suche/?q=${encodeURIComponent(emptyQuery)}&origin=inherited-unchanged`));
    await searchSettled(page);
    await expect(page.locator('[data-search-summary]')).toContainText('Keine Treffer');
    // Echter Leerzustand: Überschrift, zitierte Anfrage und Auswege mit Filterzahl.
    await expect(page.locator('[data-search-empty] h3')).toHaveText('Keine Vorschrift gefunden');
    await expect(page.locator('[data-search-empty]')).toContainText(`„${emptyQuery}“`);
    await expect(page.locator('[data-search-empty-clear]')).toContainText('(1)');
    await page.locator('[data-search-empty-clear]').click();
    await expect(page).not.toHaveURL(/origin=/u);
    await expect(page.locator('[data-search-results] .search-hit').first()).toBeVisible();
  }

  const filtered = await searchApi(request, '?q=Gesetz&origin=inherited-amended');
  expect(filtered.query.origins).toEqual(['inherited-amended']);
  expect(filtered.total).toBeGreaterThan(0);
  expect(filtered.hits.length).toBeGreaterThan(0);
  expect(filtered.hits.length).toBeLessThanOrEqual(filtered.total);
  expect(filtered.hits.every((entry) => entry.origin === 'inherited-amended')).toBe(true);
  const unfiltered = await searchApi(request, '?q=Gesetz');
  expect(unfiltered.total).toBeGreaterThan(filtered.total);
  const ignored = await searchApi(request, '?q=Gesetz&origin=bogus');
  expect(ignored.query.origins).toEqual([]);
  expect(ignored.total).toBe(unfiltered.total);
  // Autovervollständigung kennt jedes geltende Gesetz.
  const suggested = new Set((await suggestions(request)).map((entry) => entry.slug));
  for (const law of await currentDocuments(request, '&type=gesetz')) expect(suggested.has(law.slug), law.slug).toBe(true);
});

test('Amtliche Dokumente sind über die getrennten Wörter ihrer Themenbezeichnung erreichbar', { tag: '@bestand' }, async ({ page, request }) => {
  const sources = (await loadTopics()).flatMap((topic) => topic.rechtsgrundlagen);
  const { publications } = await publicationIndex(request);
  let checked = 0;
  for (const { publicationSlug, label } of sources) {
    const issue = publications.find((item) => item.slug === publicationSlug);
    if (issue?.entries.length !== 1 || !issue.entries[0].textSections?.length) continue;
    checked++;
    const query = label.match(/\p{L}{4,}/gu)!.slice(0, 2).join(' ');
    for (const scope of ['', '&versionScope=all']) {
      await page.goto(lawUrl('/suche/?q=' + encodeURIComponent(query) + scope));
      await searchSettled(page);
      await expect(page.locator('[data-search-query]')).toHaveValue(query);
      const direct = page.locator('.search-publication-direct-hit h3 a');
      const path = '/verkuendungen/' + publicationSlug + '/#' + issue.entries[0].textSections[0].id;
      await expect(direct).toHaveAttribute('href', path);
      await direct.click();
      expect(new URL(page.url()).hash).toBe('#' + issue.entries[0].textSections[0].id);
    }
  }
  test.skip(!checked && Boolean(process.env.OSTRECHT_D1_FIXTURE), 'Kein eigenständiges Themendokument im Fixture');
  expect(checked).toBeGreaterThan(0);
});
