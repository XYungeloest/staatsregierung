import assert from 'node:assert/strict';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';

import { imZeitraum } from '../apps/recht/src/lib/rechtshinweis.ts';
import { candidateFilterSql } from '../apps/recht/src/lib/runtime/store.ts';
import { effectiveVersionScope, findPublicationDirectHit, buildFtsColumnMatch, buildFtsMatch, buildSearchQueryPlan, searchScopeColumns, type NormSearchState } from '@ostrecht/recht-search/search-query.ts';
import type { SearchPublication } from '@ostrecht/recht-search/search.ts';

import { citedPublications, futureTitleQuery, parseLimit, parseOriginFilter, parseScope, parseSort, parseVersionScope } from '../apps/recht/src/pages/api/suche.json.ts';

const publication = (overrides: Partial<SearchPublication>): SearchPublication => ({
  slug: 'ogvbl-2026-9099', url: '/verkuendungen/ogvbl-2026-9099/', title: 'Ostdeutsches Gesetz- und Verordnungsblatt 2026 Nr. 9099',
  designation: 'OGVBl. 2026 Nr. 9099', aliases: ['Ostdeutsches Gesetz- und Verordnungsblatt 2026 Nr. 9099'], date: '2026-09-02',
  publication: 'OGVBl.', year: '2026', issue: '9099', ...overrides,
});
const publications = [
  publication({}),
  publication({ slug: 'ogvbl-2026-909', designation: 'OGVBl. 2026 Nr. 909', title: 'Ostdeutsches Gesetz- und Verordnungsblatt 2026 Nr. 909', aliases: ['Ostdeutsches Gesetz- und Verordnungsblatt 2026 Nr. 909'], issue: '909'}),
  publication({ slug: 'overtrbl-2026-904', designation: 'OVertrBl. 2026 Nr. 904', title: 'Ostdeutsches Vertragsblatt 2026 Nr. 904', aliases: ['Ostdeutsches Vertragsblatt 2026 Nr. 904'], publication: 'OVertrBl.', issue: '904', date: '2026-03-24' }),
  publication({ slug: 'overtrbl-2026-9040', designation: 'OVertrBl. 2026 Nr. 9040', title: 'Ostdeutsches Vertragsblatt 2026 Nr. 9040', aliases: ['Ostdeutsches Vertragsblatt 2026 Nr. 9040'], publication: 'OVertrBl.', issue: '9040', date: '2026-12-01' }),
];

/** Suchzustand für die Planprüfungen; dieselben Vorgaben wie die Suchseite. */
function searchState(overrides: Partial<NormSearchState> = {}): NormSearchState {
  return {
    q: '', exclude: '', exact: '', scope: 'all', types: [], ministries: [], subjects: [], statuses: [], origins: [],
    versionScope: 'current', includeAmendments: false, geltungstag: '', validFrom: '', validTo: '', citation: '',
    publicationSources: [], publicationYears: [], publicationIssue: '', publicationPage: '',
    sort: 'relevance', sortExplicit: false, ...overrides,
  };
}

test('zitierte Ausgaben werden an Wortgrenzen erkannt – mit und ohne Punkte, als Langtitel, nie als Teil einer anderen Nummer', () => {
  const slugs = (query: string) => citedPublications(query, publications).map((entry) => entry.slug);
  assert.deepEqual(slugs('OVertrBl. 2026 Nr. 904'), ['overtrbl-2026-904']);
  assert.deepEqual(slugs('OVertrBl 2026 Nr 904 S. 2'), ['overtrbl-2026-904']);
  assert.deepEqual(slugs('Staatsvertrag overtrbl. 2026 nr. 904'), ['overtrbl-2026-904']);
  assert.deepEqual(slugs('Ostdeutsches Vertragsblatt 2026 Nr. 9040'), ['overtrbl-2026-9040']);
  assert.deepEqual(slugs('OGVBl. 2026 Nr. 9099'), ['ogvbl-2026-9099']);
  assert.deepEqual(slugs('OGVBl. 2026 Nr. 909'), ['ogvbl-2026-909']);
  assert.deepEqual(slugs('Testbegriff'), []);
  assert.deepEqual(slugs('2026 Nr. 904'), []);
  assert.deepEqual(slugs(''), []);
});

test('Herkunftsfilter und FTS-Ausdruck bleiben fail-safe', () => {
  const plan = (overrides: Partial<NormSearchState>) => buildSearchQueryPlan(searchState(overrides));
  assert.deepEqual(parseOriginFilter(['inherited-amended', 'unbekannt', 'inherited-amended', 'ostdeutsch-original']), ['inherited-amended', 'ostdeutsch-original']);
  assert.equal(buildFtsMatch(plan({})), null);
  assert.match(buildFtsMatch(plan({ q: 'Testbegriff' })) ?? '', /"testbegriff"\*/u);
  // Mehrere Begriffe sammeln Kandidaten großzügig; die Verknüpfung leisten die UND-Bedingungen.
  assert.match(buildFtsMatch(plan({ q: 'Testbegriff Zweitbegriff' })) ?? '', /\) OR \(/u);
  // Eine Anfrage aus Normtyp oder Strukturadresse allein läuft über die Filterspalten.
  assert.equal(buildFtsMatch(plan({ q: 'Verordnungen' })), null);
  assert.equal(buildFtsMatch(plan({ q: '§ 2a' })), null);
  // Spaltenfilter je Suchbereich.
  assert.equal(searchScopeColumns('all'), null);
  assert.equal(searchScopeColumns('metadata'), null, 'Metadaten trennt die Einheitenart, nicht der Spaltenfilter');
  assert.equal(buildFtsColumnMatch(searchScopeColumns('title'), '("amt"*)'), '{title short_title abbr}: ("amt"*)');
  assert.equal(buildFtsColumnMatch(searchScopeColumns('body'), '("amt"*)'), '{label heading body}: ("amt"*)');
});

test('Anfrageparameter der Such-API werden begrenzt und fail-safe gelesen', () => {
  assert.equal(parseLimit(null), 20, 'ohne Angabe eine Seite von zwanzig Treffern');
  assert.equal(parseLimit('50'), 50);
  assert.equal(parseLimit('5000'), 100, 'die Seitengröße bleibt bei hundert');
  assert.equal(parseLimit('0'), 20);
  assert.equal(parseLimit('keine Zahl'), 20);
  assert.equal(parseScope('body'), 'body');
  assert.equal(parseScope('unbekannt'), 'all');
  assert.deepEqual(parseSort('title'), { sort: 'title', explicit: true });
  assert.deepEqual(parseSort(null), { sort: 'activity', explicit: false });
  assert.deepEqual(parseSort('unbekannt'), { sort: 'activity', explicit: false });
  assert.equal(parseVersionScope('historical'), 'historical');
  assert.equal(parseVersionScope('all'), 'all');
  assert.equal(parseVersionScope('unbekannt'), undefined);
});

test('Freie Fundstellen sind verbindliche Bedingungen vor Zählung und Paginierung', () => {
  for (const q of ['OGVBl. 2026 Nr. 909', 'OGVBl 2026 Nr 909', 'OGVBl.2026 Nr.909']) {
    const plan = buildSearchQueryPlan(searchState({ q }));
    assert.equal(plan.hasPublicationReference, true);
    assert.deepEqual(plan.publicationReferences, [{ source: 'OGVBl.', year: '2026', issue: '909', page: undefined }]);
    assert.equal(buildFtsMatch(plan), null);
    const filter = candidateFilterSql({ match: null, limit: 1, offset: 1, plan, types: ['gesetz'], validOn: '2026-09-10' });
    assert.match(filter.sql, /EXISTS .*law_versions.*publication_source.*publication_year.*issue/u);
    for (const value of ['gesetz', '2026-09-10', 'OGVBl.', '2026', '909']) assert.ok(filter.params.includes(value));
    assert.equal(findPublicationDirectHit(publications, q)?.issue, '909');
  }
  const combined = buildSearchQueryPlan(searchState({ q: 'Muster StAnzO. 2026 Nr. 9099 S. 7' }));
  assert.match(buildFtsMatch(combined) ?? '', /muster/u);
  assert.equal(combined.publicationReferences?.[0].page, '7');
  assert.equal(findPublicationDirectHit(publications, 'OGVBl. 2026 Nr. 90999'), undefined);
  const empty = buildSearchQueryPlan(searchState({}));
  assert.equal(empty.hasPublicationReference, false);
  assert.doesNotMatch(candidateFilterSql({ match: null, limit: 1, offset: 0, plan: empty }).sql, /publication_source/u);
});

test('Künftige Titel werden nur mit genauer Wortfolge neben sachfremden Volltexttreffern gesucht', () => {
  const state = searchState({ q: 'Beispiel-Förderung' });
  const unrelated = { title: 'Förderung für Musterorte', shortTitle: 'Ortsmittel', abbr: 'OM' };
  const hint = futureTitleQuery(state, [unrelated]);
  assert.ok(hint);
  assert.equal(hint.versionScope, 'future');
  assert.equal(hint.scope, 'title');
  assert.deepEqual(buildSearchQueryPlan(hint).phrases, [state.q]);
  assert.equal(futureTitleQuery(state, [{ ...unrelated, title: 'VwV Beispiel-Förderung' }]), undefined);
  for (const change of [{ scope: 'body' as const }, { versionScopeExplicit: true }, { geltungstag: '2090-01-01' },
    { exclude: 'Kosten' }, { q: 'Beispiel -Ort' }, { q: 'Ort' }, { exact: 'Muster' }]) {
    assert.equal(futureTitleQuery({ ...state, ...change }, []), undefined);
  }
  assert.equal(state.versionScope, 'current');
});

test('Vollständiges Jahreskürzel verhindert ältere Ausgaben mit demselben Präfix', () => {
  const plan = buildSearchQueryPlan(searchState({ q: 'TstG 2090/2091' }));
  const filter = candidateFilterSql({ match: buildFtsMatch(plan), plan, limit: 1, offset: 0 });
  assert.match(filter.sql, /AND \(n\.abbr = \? COLLATE NOCASE OR n\.short_title = \? COLLATE NOCASE/u);
  assert.ok(filter.params.includes('TstG 2090/2091'));
  assert.equal(buildSearchQueryPlan(searchState({ q: 'TstG' })).datedAbbreviation, undefined);
});

test('Redaktionelle Zuständigkeit ist an beiden Grenztagen sichtbar und endet unabhängig von der Norm', () => {
  const eintrag = { von: '2098-12-20', bis: '2099-01-30' };
  assert.deepEqual(['2098-12-19', '2098-12-20', '2099-01-30', '2099-01-31'].map((tag) => imZeitraum(eintrag, tag)), [false, true, true, false]);
});

test('Datums- und Ausgabensuche respektieren eine ausdrücklich gewählte Fassungsart', () => {
  const datum = searchState({ geltungstag: '2099-01-01' });
  assert.equal(effectiveVersionScope(datum), 'all');
  assert.equal(effectiveVersionScope({ ...datum, versionScopeExplicit: true }), 'current');
  assert.equal(effectiveVersionScope(searchState({}), true), 'all');
  assert.equal(effectiveVersionScope(searchState({ publicationSources: ['OGVBl.'], publicationYears: ['2099'], publicationIssue: '980' })), 'all');
  assert.equal(effectiveVersionScope(searchState({ versionScope: 'historical' }), true), 'historical');
  assert.equal(effectiveVersionScope(searchState({})), 'current');
});

test('SQL prüft vollständige Seitenintervalle je Beleg vor Anzahl, Gruppierung und Blätterung', () => {
  const db = new DatabaseSync(':memory:');
  try {
    db.exec(`CREATE TABLE law_norms(id INTEGER PRIMARY KEY);
      CREATE TABLE law_versions(norm_id INTEGER, publication_source TEXT, publication_year TEXT, publication_ref_json TEXT, temporal_kind TEXT);
      INSERT INTO law_norms VALUES (1), (2), (3), (4), (5), (6), (7);`);
    const insert = db.prepare("INSERT INTO law_versions VALUES (?, 'OGVBl.', '2026', ?, ?)");
    const add = (n: number, ref: object, kind = 'current') => insert.run(n, JSON.stringify({ issue: '909', ...ref }), kind);
    add(1, { pages: '2–5, 10–23' });
    add(1, { pages: '6-9', issue: '910' });
    add(2, { pages: '2 - 23' }, 'future');
    add(3, { startPage: '12' });
    add(4, {});
    add(5, { pages: '12a, unklar, 15–2' });
    add(6, { pages: '' });
    add(7, { pages: 'S. 3 bis 5, 12' });
    for (const free of [true, false]) {
      const rows = (page: string, scope?: 'future' | 'current', slice = false) => {
        const q = free ? 'OGVBl. 2026 Nr. 909 S. ' + page : '';
        const filter = candidateFilterSql({ match: null, limit: 1, offset: 1, includeAmendments: true,
          plan: buildSearchQueryPlan(searchState({ q })), versionScope: scope,
          ...(!free ? { publicationIssue: '909', publicationYears: ['2026'], publicationSources: ['OGVBl.'], publicationPage: page } : {}) });
        const from = ' FROM law_norms n WHERE 1' + filter.sql;
        const statement = db.prepare('SELECT n.id' + from + ' ORDER BY n.id' + (slice ? ' LIMIT 1 OFFSET 1' : ''));
        const ids = statement.all(...filter.params).map((r) => r.id);
        if (!slice) assert.equal(db.prepare('SELECT count(*) AS total' + from).get(...filter.params)?.total, ids.length);
        return ids;
      };
      for (const page of ['2', '4', '5', '10', '12', '23']) assert.ok(rows(page).includes(1), page);
      for (const page of ['1', '6', '9', '24']) assert.ok(!rows(page).includes(1), page);
      assert.deepEqual(rows('12'), [1, 2, 3, 7]);
      assert.deepEqual(rows('12', 'current', true), [3]);
      assert.deepEqual(rows('12a'), [5]);
      assert.deepEqual(rows('4', 'current'), [1, 7]);
      assert.deepEqual(rows('9', 'future'), [2]);
      for (const page of ['0', 'abc', '-1', '2x', '2.5', '2-']) assert.deepEqual(rows(page), [], page);
    }
  } finally {
    db.close();
  }
});
