/** Bestandsprüfung am lokalen Vollworker. Vergleicht mit einem expliziten Git-Stand, schreibt keine Daten. */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { basename } from 'node:path';
import { parseArgs } from 'node:util';
import { parse } from 'parse5';
import { classifyNormVersion } from '@ostrecht/shared/lib/norms/versions.ts';
import { createKnowledgeQuery } from '../packages/knowledge-query/query.mjs';
import { parsePublicationHtml } from './lib/norm-html-parser.mjs';
import { publicationParserOptions } from './lib/norm-parser-contract.mjs';

const { values: { base, origin } } = parseArgs({ options: {
  base: { type: 'string' }, origin: { type: 'string', default: 'http://127.0.0.1:4543' },
} });
assert.match(base ?? '', /^[a-f0-9]{7,40}$/u, '--base <Git-SHA> fehlt');
assert.match(origin, /^http:\/\/(?:127\.0\.0\.1|localhost):\d+$/u, 'Nur lokale Worker verwenden');
const json = (file) => JSON.parse(readFileSync(file, 'utf8'));
const original = (file) => execFileSync('git', ['show', base + ':' + file], { maxBuffer: 32 * 1024 * 1024 });
const digest = (data) => createHash('sha256').update(data).digest('hex');
const issue = (slug) => json('content/verkuendungen/' + slug + '.json');
const dir = (slug) => 'content/normen/' + slug + '/';
const clean = (s) => s.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
const pdfText = (input) => execFileSync('pdftotext', ['-raw', '-', '-'], { input, encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 });
const sig = (body) => body.filter((b) => b.type === 'signature');
const signatureText = (body) => clean(sig(body).flatMap((b) => [b.label, b.text, b.title]).join(' '));
const range = (start, end) => Array.from({ length: end - start + 1 }, (_, i) => i + start);
const counts = { issues: 0, entries: 0, originals: 0, annexes: 0, tables: 0, restored: 0, signatureBlocks: 0,
  controls: 0, editorial: 0, relations: 0, search: 0, stages: 0, dateChecks: 0, pdfs: 0, portal: 0 };

async function request(path) {
  const res = await fetch(origin + path, { redirect: 'error' });
  assert.equal(res.status, 200, path);
  return res;
}
async function pdf(path) {
  const res = await request(path);
  assert.match(res.headers.get('content-type'), /application\/pdf/u);
  return Buffer.from(await res.arrayBuffer());
}
function* nodes(root, omitNav = false) {
  if ((omitNav && root.tagName === 'nav') || ['footer', 'script', 'style'].includes(root.tagName)) return;
  yield root;
  for (const child of root.childNodes ?? []) yield* nodes(child, omitNav);
}
const attr = (node, key) => node.attrs?.find((a) => a.name === key)?.value;
const text = (node) => [...nodes(node)].map((n) => n.value ?? '').join(' ');
async function page(path) {
  const main = [...nodes(parse(await (await request(path)).text()))].find((n) => n.tagName === 'main');
  assert.ok(main, path);
  const elements = [...nodes(main, path.endsWith('/beziehungen/'))];
  const links = elements.filter((n) => n.tagName === 'a');
  return { elements, links, hrefs: links.map((n) => attr(n, 'href')), text: text(main) };
}
async function checkRelations(slug, path, meta) {
  const { elements, links, text } = await page(path + 'beziehungen/');
  const expected = [...new Set(meta.relatedNorms ?? [])].sort();
  const actual = links.filter((n) => attr(n, 'data-editorial')).map((n) => attr(n, 'href')).sort();
  assert.deepEqual(actual, expected.map((id) => '/norm/' + id + '/').sort(), path);
  for (const target of expected) {
    assert.ok(existsSync(dir(target) + 'meta.json'), target);
    assert.equal(links.filter((n) => attr(n, 'href') === '/norm/' + target + '/').length, 1, path + target);
  }
  const supplements = elements.find((n) => attr(n, 'aria-labelledby') === 'norm-recommendations-title');
  if (supplements) assert.ok([...nodes(supplements)].filter((n) => n.tagName === 'a').length <= 5, path);
  if (slug === 'bekanntmachung-kritis-erstbestimmung') assert.doesNotMatch(text, /Nahtmaterial|Catgut/iu);
  if (slug === 'bezuegehinweise-2027') assert.ok(actual.includes('/norm/ostdeutsches-besoldungsgesetz/'));
  counts.relations++;
}
function* blocks(list) {
  for (const b of list) {
    yield b;
    yield* blocks(b.children ?? []);
  }
}
async function checkIssue(pub) {
  const gazette = await page('/verkuendungen/' + pub.slug + '/');
  assert.ok(gazette.hrefs.includes(pub.pdf), pub.slug);
  const sources = {};
  for (const { localSource: file, sha256, mediaType } of pub.sourceReferences) {
    const data = readFileSync(file);
    assert.equal(digest(data), sha256, file);
    assert.ok(data.equals(original(file)), file);
    sources[mediaType] = { file, data };
    counts.originals++;
  }
  const { file, data } = sources['text/html'];
  const sourcePdf = sources['application/pdf'].data;
  assert.ok((await pdf(pub.pdf)).equals(sourcePdf), pub.pdf);
  const name = basename(file);
  const parsed = parsePublicationHtml(name, data.toString(), publicationParserOptions(name));
  const day = '2026-12-16';
  for (const [index, { normSlug: slug, versionId: id }] of pub.entries.entries()) {
    const meta = json(dir(slug) + 'meta.json');
    const versionFile = dir(slug) + 'versions/' + id + '.json';
    const version = json(versionFile);
    const previous = JSON.parse(original(versionFile));
    const path = '/norm/' + slug + '/';
    const fixed = path + 'version/' + id + '/';
    const restored = index === 0 && pub.date === day;
    const without = version.body.filter((b) => b.type !== 'signature');
    for (const type of ['annex', 'table']) {
      const byType = (body) => [...blocks(body)].filter((b) => b.type === type);
      assert.deepEqual(byType(version.body), byType(previous.body), slug + ' ' + type);
      counts[type === 'annex' ? 'annexes' : 'tables'] += byType(version.body).length;
    }
    assert.deepEqual({ ...version, body: restored ? without : version.body }, previous, versionFile);
    if (index === 0) {
      const signatures = sig(version.body);
      assert.ok(signatures.length > 0, slug);
      assert.deepEqual(signatures, sig(parsed.body), slug);
      if (restored) {
        assert.deepEqual(version.body.map((b) => b.type), parsed.body.map((b) => b.type), slug);
        const firstSign = version.body.findIndex((b) => b.type === 'signature');
        const annex = version.body.findIndex((b) => b.type === 'annex');
        const afterAnnex = pub.publication === 'StAnzO.' && [...range(48, 57), ...range(63, 67)].includes(Number(pub.issue));
        if (annex !== -1) assert.equal(firstSign > annex, afterAnnex, slug);
        assert.equal(signatures.filter((s) => s.label).length, 1, slug);
        assert.equal(sig(previous.body).length, 0, slug);
        assert.ok(clean(pdfText(sourcePdf)).includes(signatureText(version.body)), 'Original-PDF ' + slug);
        counts.restored++;
        counts.signatureBlocks += signatures.length;
      } else counts.controls++;
      const reading = await page(fixed);
      const htmlBlocks = reading.elements.filter((n) => attr(n, 'class')?.split(' ').includes('norm-signatures'));
      assert.equal(htmlBlocks.length, 1, fixed);
      assert.equal(clean(text(htmlBlocks[0])), signatureText(version.body), fixed);
      const readingText = clean(pdfText(await pdf(fixed + 'fassung.pdf')));
      assert.ok(readingText.includes(signatureText(version.body)), 'Lesefassung ' + fixed);
      counts.pdfs++;
    }
    counts.editorial += new Set(meta.relatedNorms ?? []).size;
    await checkRelations(slug, path, meta);
    await checkRelations(slug, fixed, meta);
    if (pub.publication === 'StAnzO.' && Number(pub.issue) >= 83) {
      const q = encodeURIComponent(pub.publication + ' ' + pub.year + ' Nr. ' + pub.issue);
      const results = await (await request('/api/suche.json?q=' + q)).json();
      assert.equal(results.publicationDirectHit?.slug, pub.slug);
      assert.equal(results.hits[0]?.slug, slug);
      assert.equal(results.hits[0].versionKind, classifyNormVersion({ meta }, version, results.referenceDate));
      if (Number(pub.issue) === 86) assert.match(JSON.stringify(version.body), /Amtsgericht Leipzig.*HRB 90270/u);
      if (Number(pub.issue) === 87) {
        assert.match(JSON.stringify(version.body), /§ 5 des Nachbarschaftsgesetzes/u);
        assert.equal(version.validFrom, '2027-01-01');
        assert.equal(classifyNormVersion({ meta }, version, pub.date), 'future');
      }
      counts.search++;
    }
    counts.entries++;
  }
  counts.issues++;
}
for (const n of range(100, 118)) await checkIssue(issue('ogvbl-2026-' + n));
for (const n of range(48, 87)) await checkIssue(issue('stanzo-2026-' + n));
assert.deepEqual([counts.issues, counts.entries, counts.originals, counts.restored, counts.signatureBlocks, counts.controls],
  [59, 65, 118, 46, 53, 13]);

// Das Staatsportal wird statisch gebaut. Nur den Inhalt der Seite und seine Querverweise prüfen.
for (const [path, number, phrases] of [
  ['themen/kommunen-regionen-und-berlin', 83, ['13 Bezirken', '14. Januar 2027 um 18 Uhr']],
  ['themen/demokratie-und-sicherheit', 84, ['17. März 2027', '1. April 2027', '30. Juni 2027']],
  ['themen/oeffentliche-wirtschaft-und-strukturwandel', 85, ['4. Januar 2027', 'Wahlversammlung']],
  ['themen/energie-und-klima', 86, ['HRB 90270', '1.000.000 Euro']],
  ['themen/nachbarschaft-und-europa', 87, ['Koordinierungsstelle Nachbarschaft', '1. Januar 2027']],
  ['presse/termine/erste-bezirkstagswahl', 83, ['21. Dezember', '14. Januar 2027', 'Berlin']],
  ['presse/termine/erstwahl-verwaltungsrat-rohstoffwerke', 85, ['Feiertagen', '29. Dezember', '2. Januar', 'Ersatzpersonen']],
  ['presse/pressemitteilungen/erste-bezirkstagswahl-am-21-maerz-2027', 83, ['13 Bezirken', '21. Dezember']],
  ['staatsregierung/beteiligungen', null, ['Ostdeutsche Energiegesellschaft mbH', 'HRB 90270', '1.000.000 Euro']],
]) {
  const document = parse(readFileSync('apps/portal/dist/client/' + path + '/index.html', 'utf8'));
  const main = [...nodes(document)].find((node) => node.tagName === 'main');
  assert.ok(main, path);
  const content = text(main);
  for (const phrase of phrases) assert.ok(clean(content).includes(clean(phrase)), path + ' ' + phrase);
  assert.doesNotMatch(content, /80-Prozent-Regel|extern-fristgerecht|Verfahrensannahme/u);
  if (number) {
    const slug = issue('stanzo-2026-' + number).entries[0].normSlug;
    assert.ok([...nodes(main, true)].some((node) => node.tagName === 'a'
      && attr(node, 'href') === 'https://recht.freistaat-ostdeutschland.de/norm/' + slug + '/'), path);
  }
  counts.portal++;
}

const query = createKnowledgeQuery();
const stages = [
  [83, '2026-10-15', '2027-01-01', ['§ 3', '§ 4', '§ 9', '§ 10']],
  [94, '2026-11-14', '2027-01-01', ['§ 3']],
  [105, '2027-01-01', '2027-08-01', ['§ 2']],
];
for (const [n, first, second, paragraphs] of stages) {
  const pub = issue('ogvbl-2026-' + n);
  const slug = pub.entries[1].normSlug;
  const meta = json(dir(slug) + 'meta.json');
  const history = json(dir(slug) + 'history.json');
  const path = '/norm/' + slug + '/';
  const timeline = await page(path + 'history/');
  const publication = '/verkuendungen/' + pub.slug + '/';
  assert.ok(timeline.hrefs.filter((href) => href === publication).length >= 2, slug);
  assert.match(timeline.text, /Weitere Stufe|Inkrafttretensstufe/u);
  const state = query('get_legal_state', { norm: slug }).items;
  for (const id of [first, second]) {
    const file = dir(slug) + 'versions/' + id + '.json';
    const version = json(file);
    assert.deepEqual(version, JSON.parse(original(file)), file);
    const kind = id === first ? 'initial' : 'commencement';
    assert.ok(state.find((v) => v.versionId === id)?.events.some((e) => e.type === kind));
    assert.deepEqual(history.entries.filter((e) => e.affectingVersionId === id).map((e) => e.type), [kind]);
    const dayBefore = (date) => new Date(Date.parse(date) - 86400000).toISOString().slice(0, 10);
    if (id === first) {
      const early = [...blocks(version.body)].filter((b) => b.type === 'paragraph');
      assert.deepEqual(early.map((b) => b.label), paragraphs);
      if (n === 94) assert.deepEqual(early[0].children.map((b) => b.label), ['(2)']);
      assert.equal(version.validTo, dayBefore(second));
    }
    const fixed = path + 'version/' + id + '/';
    for (const date of [dayBefore(id), id]) {
      assert.equal(classifyNormVersion({ meta }, version, date), date === id ? 'current' : 'future');
      const selected = await page(path + 'history/?datum=' + date);
      const result = selected.elements.find((node) => node.tagName === 'p' && attr(node, 'role') === 'status');
      assert.ok(result, slug + date);
      const expected = date === id ? id : id === first ? null : first;
      if (expected) assert.ok(text(result).includes(expected.split('-').reverse().join('.')), slug + date);
      else assert.match(text(result), /keine Fassung/u);
      const link = [...nodes(result)].find((node) => node.tagName === 'a');
      if (expected) assert.ok([path, path + 'version/' + expected + '/'].includes(attr(link, 'href')));
      else assert.equal(link, undefined);
      counts.dateChecks++;
    }
    const html = await page(fixed);
    const facts = await page(fixed + 'daten/');
    const reading = pdfText(await pdf(fixed + 'fassung.pdf'));
    const citation = text(facts.elements.find((node) => attr(node, 'data-full-citation') !== undefined));
    assert.ok(clean(citation).includes(clean(pub.publication + ' 2026 Nr. ' + n)));
    for (const display of [html, facts]) {
      assert.ok(display.hrefs.includes(publication) && display.hrefs.includes(pub.pdf), fixed);
      assert.ok(clean(display.text).includes(clean(citation)), fixed);
    }
    assert.ok(clean(reading).includes(clean(citation)) && clean(reading).includes(clean(meta.dateNote)), fixed);
    assert.doesNotMatch([html.text, facts.text, timeline.text, reading].join(' '), /zuletzt\s+durch|Änderung zum/u);
    counts.stages++;
    counts.pdfs++;
  }
}

// Keine Rückwirkung auf ältere Ausgaben und keine erfundene HTML-Quelle.
for (const n of [70, 72, 83, 94, 99]) {
  const pub = issue('ogvbl-2026-' + n);
  for (const { normSlug, versionId } of pub.entries) {
    const file = dir(normSlug) + 'versions/' + versionId + '.json';
    assert.ok(readFileSync(file).equals(original(file)), file);
  }
}
for (const n of [46, 47]) {
  const pub = issue('stanzo-2026-' + n);
  assert.deepEqual(pub.sourceReferences.map((s) => s.mediaType), ['application/pdf']);
  assert.ok(pub.entries.every((e) => !e.normSlug));
}
function deadlines(norm, date) {
  const { items, total } = query('list_deadlines', { norm, date, limit: 25 });
  assert.equal(items.length, total);
  assert.ok(items.every((row) => row.timeZone === 'Europe/Berlin'));
  return items;
}
for (const [n, dates] of [[83, ['2026-12-21', '2026-12-22']], [85, range(23, 31).map((d) => '2026-12-' + d).concat('2027-01-02', '2027-01-04')]]) {
  const norm = issue('stanzo-2026-' + n).entries[0].normSlug;
  const open = query('list_open_mandates', { norm }).items;
  assert.deepEqual(open.map((r) => r.id), n === 83 ? [] : ['mandate-stanzo-2026-85-ergebnis']);
  for (const [i, date] of dates.entries()) {
    const found = deadlines(norm, date);
    if (n === 83) assert.deepEqual(found.map((r) => [r.status, r.open]), [['extern-fristgerecht', false]]);
    else assert.equal(found.length, [1, 1, 1, 1, 2, 1, 1, 1, 3, 3, 6][i], date);
  }
}
for (const n of [2, 3]) {
  const pub = issue('overtrbl-2026-0' + n);
  const rows = pub.entries.flatMap((e) => query('list_open_mandates', { norm: e.normSlug }).items);
  assert.ok(rows.some((r) => r.provision === 'Artikel 2 Absatz 2' && r.open && r.title.includes('Bekanntmachung')), pub.slug);
}
for (const [date, id] of [
  ['2027-01-01', 'stanzo-2026-84-register'],
  ['2027-01-14', 'stanzo-2026-83-wahlvorschlaege'],
  ['2027-03-17', 'ogvbl-111-registrierung'],
  ['2027-04-01', 'stanzo-2026-84-neubewertung'],
  ['2027-06-30', 'ogvbl-94-erste-risikoanalyse-resilienzplaene'],
]) {
  const match = deadlines(undefined, date).filter((row) => row.id === 'mandate-' + id);
  assert.equal(match.length, 1, id);
  if (date === '2027-01-14') assert.match(match[0].deadline, /18 Uhr/u);
  else assert.equal(match[0].validFrom, '2027-01-01');
}
console.log(counts);
