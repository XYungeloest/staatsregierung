import assert from 'node:assert/strict';
import test from 'node:test';
import { buildNormRelations } from '@ostrecht/shared/lib/norms/relations.ts';
import { getNormUrl } from '@ostrecht/shared/lib/norms/routes.ts';
import type { NormHistoryEntry, NormRecord, NormType } from '@ostrecht/shared/lib/norms/schema.ts';
import { buildChangeFeed, loadChangeService } from '../apps/recht/src/lib/change-service.ts';
import { historySource } from '../apps/recht/src/lib/history-sources.ts';
import { klarstellungen } from '../apps/recht/src/lib/rechtshinweis.ts';
import { createFileNormStore, type VersionSource, type VersionSources } from '../apps/recht/src/lib/runtime/store.ts';
import { fixtureCorpus } from './helpers/fixture-corpus.ts';

function source(issue: string, date: string, type: NormType): VersionSource {
  return {
    versionId: date, type,
    reference: {
      publicationSlug: 'blatt-' + issue, publicationTitle: 'Testblatt Nr. ' + issue,
      publicationDate: date, publication: 'TBl.', issue, entryId: 'akt', entryTitle: 'Muster',
      citation: `Testakt (TBl. 2030 Nr. ${issue} S. 2)`, startPage: '2', pages: '2–8',
    },
  };
}

function record(slug: string, type: NormType): NormRecord {
  const norm = structuredClone(fixtureCorpus().norms[0]);
  norm.meta = { ...norm.meta, id: slug, slug, type, affectedByNorms: [], affectedNorms: [] };
  norm.history = { initialVersionId: '2031-01-01', entries: [] };
  return norm;
}

const entries: NormHistoryEntry[] = [
  { type: 'initial', date: '2030-10-01', title: 'Erlass', citation: 'Muster (TBl. 2030 Nr. 501 S. 2)', affectingVersionId: '2031-01-01' },
  { type: 'amendment', date: '2031-01-01', title: 'Änderung', citation: 'Änderung (TBl. 2030 Nr. 502 S. 4)', relatedNorm: 'novelle', affectingVersionId: '2031-01-01' },
  { type: 'notice', date: '2030-12-10', title: 'Druckfehler', citation: 'Berichtigung (TBl. 2030 Nr. 503 S. 5–6)', relatedNorm: 'korrektur', affectingVersionId: '2031-01-01' },
];

test('Ein Geltungsbeginn mit drei getrennten Veröffentlichungen und genauer Einzelstelle', () => {
  const norm = record('stamm', 'gesetz');
  const sources: VersionSources = new Map([
    ['stamm', [{ ...source('501', '2030-10-02', 'gesetz'), versionId: '2031-01-01' }]],
    ['novelle', [source('502', '2030-11-03', 'aenderungsvorschrift')]],
    ['korrektur', [source('503', '2030-12-10', 'berichtigung'), source('5030', '2030-12-11', 'berichtigung')]],
  ]);
  assert.deepEqual(entries.map((entry) => {
    const { reference, label, correction } = historySource(norm, entry, sources);
    return [reference?.publicationSlug, reference?.publicationDate, label, correction];
  }), [
    ['blatt-501', '2030-10-02', 'TBl. 2030 Nr. 501 S. 2', false],
    ['blatt-502', '2030-11-03', 'TBl. 2030 Nr. 502 S. 4', false],
    ['blatt-503', '2030-12-10', 'TBl. 2030 Nr. 503 S. 5–6', true],
  ]);
  sources.delete('novelle');
  assert.equal(historySource(norm, entries[1], sources).reference, undefined);
  assert.equal(historySource(norm, entries[1], sources).label, 'TBl. 2030 Nr. 502 S. 4');
  assert.equal(historySource(norm, { ...entries[2], relatedNorm: null }, sources).reference, undefined);
  assert.equal(historySource(norm, { ...entries[2], citation: '' }, sources).reference, undefined);
});

test('Berichtigung und materielle Änderung werden in beiden Richtungen genau einmal belegt', () => {
  const norm = record('stamm', 'gesetz');
  const act = record('korrektur', 'berichtigung');
  const change = record('novelle', 'aenderungsvorschrift');
  const note = record('hinweis', 'bekanntmachung');
  norm.meta.affectedByNorms = [act.meta.slug, change.meta.slug];
  act.meta.affectedNorms = [norm.meta.slug];
  norm.history.entries = [...entries, { ...entries[2], relatedNorm: note.meta.slug }];
  const relations = buildNormRelations([norm, act, change, note]);
  assert.deepEqual(relations.get('stamm')?.map((row) => row.kind), ['corrected-by', 'amended-by']);
  assert.deepEqual(relations.get('korrektur')?.map((row) => [row.kind, row.citation, row.resultingVersionId]),
    [['corrects', entries[2].citation, '2031-01-01']]);
  assert.deepEqual(relations.get('novelle')?.map((row) => row.kind), ['amends']);
  assert.deepEqual(relations.get('hinweis'), []);
});

test('Gleiche Tage und mehrere Belege folgen auch im Dateispeicher der binären D1-Reihenfolge', async () => {
  const records = ['Ämter', 'Zulagen'].map((title, i) => {
    const norm = record('ziel-' + i, 'gesetz');
    for (const version of norm.versions) version.title = title;
    norm.history.entries = ['Änderung', 'Beitrag'].map((text) => ({ ...entries[1], title: text, citation: text }));
    return norm;
  });
  const store = createFileNormStore({ loadAllNorms: async () => records, loadAllVerkuendungen: async () => [] });
  const rows = await store.listChanges({ changeTypes: ['amendment'], limit: 2, order: 'asc', distinctNorms: true });
  assert.deepEqual(rows.map((row) => [row.normTitle, row.citation]), [['Zulagen', 'Beitrag'], ['Ämter', 'Beitrag']]);
});

test('Eine veröffentlichte Berichtigung erscheint ohne Neugeltung mit stabiler Feed-Kennung', async () => {
  const act = record('korrektur', 'berichtigung');
  act.meta.publicationDate = '2030-12-10';
  delete act.meta.effectiveDate;
  act.history.entries = [{ ...entries[0], citation: entries[2].citation }];
  const store = createFileNormStore({ loadAllNorms: async () => [act], loadAllVerkuendungen: async () => [] });
  const columns = await loadChangeService(store, '2030-12-10');
  assert.deepEqual(columns.flatMap(({ key, entries }) => entries.map(({ date }) => [key, date])), [['corrections', '2030-12-10']]);
  const feed = buildChangeFeed(columns, { baseUrl: new URL('https://recht.example/') });
  assert.match(feed, /Berichtigung veröffentlicht<\/title>/u);
  assert.match(feed, /korrektur:2030-12-10:initial<\/guid><category>Berichtigungen/u);
  assert.match(feed, /TBl\. 2030 Nr\. 503 S\. 5–6/u);
  assert.doesNotMatch(feed, /erstmals in Kraft/u);
});

test('Klarstellung an der ausgewählten Fassung ab Veröffentlichung mit eindeutigem Beleg', () => {
  const norm = record('ziel', 'gesetz');
  const version = norm.versions[0];
  const note = { label: 'Klarstellung vom 10. Dezember 2030 (TBl. Nr. 504 S. 2)', text: 'Anwendung ab Januar.' };
  version.sourceNotes = [note, { label: 'Amtliche Berichtigung', text: 'Schreibweise' }];
  const sources: VersionSources = new Map([['quelle', [source('504', '2030-12-10', 'bekanntmachung')]]]);
  assert.deepEqual(klarstellungen(norm, version, sources, '2030-12-10'), []);
  norm.meta.relatedNorms = ['quelle'];
  assert.deepEqual(klarstellungen(norm, version, sources, '2030-12-09'), []);
  assert.deepEqual(klarstellungen(norm, version, sources, '2030-12-10'),
    [{ text: note.text, url: getNormUrl('quelle'), beleg: note.label }]);
  // Einzelseite nur als Seitenbereich, ohne eigenes startPage.
  delete sources.get('quelle')![0].reference!.startPage;
  assert.equal(klarstellungen(norm, version, sources, '2031-02-01')[0].url, getNormUrl('quelle'));
  assert.deepEqual(klarstellungen(norm, { ...version, sourceNotes: [] }, sources, '2031-01-01'), []);
});
