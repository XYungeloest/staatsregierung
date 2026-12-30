import assert from 'node:assert/strict';
import test from 'node:test';
import { parseHomeContent, parsePressemitteilung } from '@ostrecht/shared/lib/portal/schema.ts';
import { topicDateHighlights, topicDateLabel } from '@ostrecht/shared/lib/portal/topics.ts';
import { getHomeUrl, getTopicUrl } from '@ostrecht/shared/lib/portal/routes.ts';
import { normalizeSearchValue, pressCountLabel } from '@ostrecht/shared/lib/portal/search-text.ts';
import { currentLawStatements } from '../apps/portal/src/lib/project-status.ts';
import { sharePreview } from '../apps/portal/src/lib/share-preview.ts';
import { activeSolidarity, agreementStatus, flagDates, flagPeriod, solidarityForPage } from '../apps/portal/src/lib/solidarity.ts';

const band = {
  topicSlug: 'schwerpunkt', letterSlug: 'brief', title: 'Thema', intro: 'Mehr dazu',
  validFrom: '2030-12-30', validUntil: '2031-01-03',
};

test('Hervorhebung und angeordneter Zeitraum beginnen unabhängig und enden einschließlich des letzten Tages', () => {
  const active = (day: string) => activeSolidarity(band, day);
  const period = (day: string) => flagPeriod(day, '2030-12-31', '2031-01-03');
  assert.equal(activeSolidarity(undefined, band.validFrom), undefined);
  assert.equal(active('2030-12-29'), undefined);
  assert.equal(active('2030-12-30'), band);
  assert.match(period('2030-12-30'), /beginnt/);
  for (const day of ['2030-12-31', '2031-01-01', '2031-01-03']) {
    assert.equal(active(day), band);
    assert.match(period(day), /läuft/);
  }
  assert.equal(active('2031-01-04'), undefined);
  assert.match(period('2031-01-04'), /außer Kraft/);
  assert.throws(() => parseHomeContent({
    hero: { eyebrow: 'A', title: 'B', lead: 'C', image: '/bild.jpg', imageAlt: 'Bild', searchLabel: 'Suche', searchPlaceholder: 'Suchen' },
    portalAccesses: [], importantItems: [], solidarity: { ...band, validUntil: '2030-12-29' },
  }), /Zeitraum/);
});

test('Zweisprachige Pressemitteilung behält beide Wortlaute und ein geprüftes lokales Original', () => {
  const originalPdf = { href: '/assets/presse/dokument.pdf', sha256: 'a'.repeat(64), bytes: 42, pages: 2 };
  const spanish = { title: 'Invitación', dateline: 'Dresde', body: ['Buenos días'] };
  const release = {
    slug: 'einladung', title: 'Einladung', date: '2030-12-30', ressort: 'Büro', teaser: 'Am Montag',
    image: '/bild.jpg', imageAlt: 'Eingang', tags: [], isFeatured: false, body: ['Guten Tag'], originalPdf, spanish,
  };
  const parse = (fields: object) => parsePressemitteilung({ ...release, ...fields }, 'Meldung');
  assert.deepEqual(parse({}).spanish, spanish);
  assert.deepEqual(parse({}).body, release.body);
  assert.deepEqual(parse({}).originalPdf, originalPdf);
  assert.throws(() => parse({ spanish: { ...spanish, body: [] } }), /Wortlaut/);
  for (const invalid of [{ href: '/assets/recht/dokument.pdf' }, { href: '/assets/presse/../fremd.pdf' },
    { sha256: 'abc' }, { bytes: 0 }, { pages: 0 }]) {
    assert.throws(() => parse({ originalPdf: { ...originalPdf, ...invalid } }), /originalPdf/);
  }
});

test('Je nach Route erscheint genau eine Aktion, nach dem letzten Tag keine', () => {
  for (const [url, variant] of [[getHomeUrl(), 'home'], [getTopicUrl(band.topicSlug), 'topic'], [getTopicUrl('anderes'), 'bar']]) {
    assert.equal(solidarityForPage(band, band.validFrom, url)?.variant, variant);
    assert.equal(solidarityForPage(band, band.validUntil, url)?.variant, variant);
    assert.equal(solidarityForPage(band, '2031-01-04', url), undefined);
  }
});

test('Unterzeichnung, Wirksamkeit und Ende der Vereinbarung sind unabhängig vom Aktionsband', () => {
  const agreement = { signed: '2031-01-01', effective: '2031-01-02', until: '2031-12-31',
    declarationSlug: 'erklaerung', headline: 'Titel', summary: 'Kurz', intro: 'Lang' };
  const page = (date: string) => solidarityForPage({ ...band, agreement }, date, '/');
  assert.equal(page(band.validFrom)?.agreement, undefined);
  assert.equal(agreementStatus(agreement, band.validFrom), undefined);
  assert.equal(page(agreement.signed)?.agreement, agreement);
  assert.equal(agreementStatus(agreement, agreement.signed), 'signed');
  assert.equal(agreementStatus(agreement, agreement.effective), 'effective');
  assert.equal(page(agreement.until), undefined);
  assert.equal(agreementStatus(agreement, agreement.until), 'effective');
  assert.equal(agreementStatus(agreement, '2032-01-01'), 'ended');
  assert.throws(() => parseHomeContent({
    hero: { eyebrow: 'A', title: 'B', lead: 'C', image: '/bild.jpg', imageAlt: 'Bild', searchLabel: 'Suche', searchPlaceholder: 'Suchen' },
    portalAccesses: [], importantItems: [], solidarity: { ...band, agreement: { ...agreement, until: agreement.signed } } }), /Reihenfolge/);
});

test('Laufende Zeiträume, nächster Termin und Geltung sind unabhängig', () => {
  const running = { date: '2031-01-02', endDate: '2031-01-03', label: 'Zeitraum', moduleId: 'beflaggung' };
  const next = { date: '2031-01-05', label: 'Beratung' };
  const topic = { keyDates: [{ ...running, moduleId: 'anderes', date: '2030-10-01', endDate: '2030-11-30' }, next, running], modules: [] };
  assert.equal(flagDates(topic.keyDates), running);
  assert.equal(topicDateLabel(running, '2031-01-01'), 'Nächster Termin');
  const sources = [
    { whileInForce: 'Befristet', norm: { effectiveDate: '2031-01-01', expiryDate: running.endDate } },
    { whileInForce: 'Dauerhaft', norm: { effectiveDate: running.date } },
    { whileInForce: 'Unbelegt' },
  ];
  assert.deepEqual(currentLawStatements(sources, '2031-01-01'), ['Befristet']);
  for (const day of [running.date, running.endDate]) {
    assert.deepEqual(topicDateHighlights(topic, day), [running, next]);
    assert.equal(topicDateLabel(running, day), 'Laufender Zeitraum');
    assert.equal(topicDateLabel(next, day), 'Nächster Termin');
    assert.deepEqual(currentLawStatements(sources, day), ['Befristet', 'Dauerhaft']);
  }
  assert.deepEqual(topicDateHighlights(topic, '2031-01-04'), [next]);
  assert.deepEqual(currentLawStatements(sources, '2031-01-04'), ['Dauerhaft']);
});

test('Kontext nur in der geteilten Vorschau und genau einmal im Titel', () => {
  const original = { title: 'Einladung', teaser: 'Am Montag' };
  assert.equal(sharePreview(original), undefined);
  for (const simulationContext of ['politics', 'donations'] as const) {
    const preview = sharePreview({ ...original, simulationContext })!;
    assert.equal(preview.title, 'Politiksimulation · Einladung');
    assert.match(preview.description, /^Politische Simulation .*fiktiven .*Am Montag$/u);
    assert.deepEqual(sharePreview({ ...original, title: preview.title, simulationContext }), preview);
    assert.equal(original.title, 'Einladung');
  }
});

test('Archiv normalisiert Akzente auf beiden Seiten und zählt nur sichtbare Meldungen', () => {
  const text = normalizeSearchValue('Invitación de Muñoz in Großstadt');
  for (const query of ['Invitacion', 'Munoz', 'MUÑOZ'.normalize('NFD'), 'Grossstadt']) {
    assert.ok(text.includes(normalizeSearchValue(query)));
  }
  assert.equal(text.includes(normalizeSearchValue('Porto')), false);
  assert.deepEqual([0, 1, 3].map(pressCountLabel), ['0 Mitteilungen sichtbar', '1 Mitteilung sichtbar', '3 Mitteilungen sichtbar']);
});
