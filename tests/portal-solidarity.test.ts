import assert from 'node:assert/strict';
import test from 'node:test';
import { parseHomeContent, parsePressemitteilung } from '@ostrecht/shared/lib/portal/schema.ts';
import { topicDateHighlights, topicDateLabel } from '@ostrecht/shared/lib/portal/topics.ts';
import { getHomeUrl, getTopicUrl } from '@ostrecht/shared/lib/portal/routes.ts';
import { normalizeSearchValue, pressCountLabel } from '@ostrecht/shared/lib/portal/search-text.ts';
import { applicationPeriod } from '../apps/portal/src/lib/funding.ts';
import { validPressCredit } from '@ostrecht/shared/lib/portal/photo-credits.ts';
import type { Verkuendung } from '@ostrecht/shared/lib/norms/publications.ts';
import { currentLawStatements, topicPublications } from '../apps/portal/src/lib/project-status.ts';
import { sharePreview } from '../apps/portal/src/lib/share-preview.ts';
import { activeSolidarity, agreementStatus, flagDates, flagPeriod, solidarityForPage, topicView } from '../apps/portal/src/lib/solidarity.ts';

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

test('Ein Ausgabetag bleibt vollständig, numerisch und von älteren sowie künftigen Belegen getrennt', () => {
  const date = '2031-02-01';
  const issue = (number: string, day = date, sheet = 'A') => ({
    label: 'Titel ' + number,
    publication: { slug: sheet + '-' + number, issue: number, year: 2031, publication: sheet, date: day } as Verkuendung,
  });
  const result = topicPublications([issue('11'), issue('9'), issue('10'), issue('9'), issue('9', date, 'B'),
    issue('12', '2031-02-02'), issue('8', '2031-01-31'), { label: 'Ohne Beleg' }], date);
  assert.deepEqual(result.current.map((item) => item.publication.slug), ['A-9', 'A-10', 'A-11', 'B-9']);
  assert.deepEqual(result.older.map((item) => item.publication.slug), ['A-8']);
  assert.deepEqual(topicPublications([], date), { current: [], older: [] });
});

test('Vereinbarung und Rechtsgrundlagen gelten unabhängig von Aufruf und Aktionszeitraum', () => {
  const agreement = { effective: '2031-01-02', until: '2031-12-31' };
  const references = [{ norm: { effectiveDate: '2031-02-01', expiryDate: '2032-12-31' }, whileInForce: 'Regelung' }];
  const current = (date: string) => currentLawStatements(references, date, agreement);
  assert.deepEqual(current('2031-01-01'), []);
  assert.equal(current(agreement.effective).length, 1);
  assert.equal(activeSolidarity(band, '2031-02-01'), undefined);
  assert.equal(current('2031-02-01').length, 2);
  assert.equal(current(agreement.until).length, 2);
  assert.deepEqual(current('2032-01-01'), ['Regelung']);
  assert.deepEqual(current('2033-01-01'), []);
});

test('Nur ein belegter Jahresaufruf öffnet sein Verfahren, auch bei später Sechswochenfrist', () => {
  const interval = { effectiveDate: '2031-01-01', expiryDate: '2032-12-31' };
  const programme = { procedure: 'annual-call', deadline: '03-01', notices: [
    { year: 2031, published: '2031-02-10', href: '/aufruf/' },
  ] } as const;
  const period = (date: string, notices = [...programme.notices]) => applicationPeriod({ ...programme, notices }, interval, date);
  assert.equal(period('2031-02-09').end, undefined);
  assert.equal(period('2031-02-10').state, 'open');
  assert.equal(period('2031-02-10', []).state, 'waiting');
  assert.equal(period('2031-03-01').end, '2031-03-24');
  assert.equal(period('2031-03-24').state, 'open');
  assert.equal(period('2031-03-25').state, 'closed');
  assert.equal(period('2032-01-01').state, 'waiting');
  assert.equal(period('2032-12-31').end, undefined);
  assert.equal(period('2033-01-01').state, 'expired');
  assert.equal(applicationPeriod({ ...programme, deadline: '04-30', notices: [...programme.notices] }, interval, '2031-03-01').end, '2031-04-30');
  const release = (date: string, published?: string) => applicationPeriod({
    procedure: 'release', deadline: '09-30',
    notices: published ? [{ year: 2031, published, href: '/freigabe/' }] : [],
  }, interval, date);
  assert.equal(release('2031-09-30').state, 'waiting');
  assert.equal(release('2031-09-30', '2031-09-30').state, 'open');
  assert.equal(release('2031-10-01', '2031-09-30').state, 'closed');
  assert.equal(release('2031-10-01').state, 'closed');
});

test('Briefing und FAQ übernehmen nur belegte Programme und den Stand des jeweiligen Verfahrens', () => {
  const agreement = { signed: '2030-12-30', effective: '2030-12-31', until: '2031-12-31' };
  const items = [
    { normSlug: 'hilfe', shortLabel: 'Soforthilfe', procedure: 'release', deadline: '06-30', notices: [] },
    { normSlug: 'austausch', shortLabel: 'Austausch', procedure: 'annual-call', deadline: '04-15',
      notices: [{ year: 2031, published: '2031-04-04', href: '/aufruf/' }] },
  ];
  const topic = {
    slug: band.topicSlug, updatedAt: '2030-12-30', keyDates: [{ date: band.validFrom, target: 'vereinbarung' }],
    modules: [{ id: 'vereinbarung' }, { type: 'funding', id: 'angebote', items }],
    faq: [{ href: '#vereinbarung', answer: 'Höchstbetrag' }, { href: '#angebote', answer: 'Förderbedingungen' }],
    rechtsgrundlagen: [], naechsteSchritte: [],
  } as unknown as Parameters<typeof topicView>[0];
  const sources = items.map(({ normSlug }, i) => ({
    group: 'angebote', normSlug, label: normSlug, publication: { pdf: '/test.pdf', date: '2030-12-31', entries: [{ normSlug }] },
    norm: { slug: normSlug, effectiveDate: '2031-01-01', expiryDate: i ? '2032-12-31' : '2031-12-31' },
  })) as Parameters<typeof topicView>[1];
  const view = (day: string) => topicView(topic, sources, day, { ...band, agreement } as Parameters<typeof topicView>[3]);
  assert.equal(view('2030-12-29').visible, false);
  assert.deepEqual(view(agreement.signed).faq.map((item) => item.answer), ['Höchstbetrag']);
  assert.match(view('2031-04-03').faq[1].answer, /Noch kein Aufruf für 2031/);
  const open = view('2031-04-04');
  assert.match(open.faq[1].answer, /Mittelfreigabe.*Austausch.*Anträge möglich.*16. Mai 2031/);
  assert.equal(open.briefing.updatedAt, '2031-04-04');
  assert.match(view('2031-07-01').faq[1].answer, /Antragsfrist.*beendet/);
  const later = view('2032-01-01');
  assert.match(later.briefing.faq[0].answer, /Abwicklung/);
  assert.match(later.faq[1].answer, /außer Kraft.*Noch kein Aufruf für 2032/);
  assert.doesNotMatch(later.faq[1].answer, /Mittelfreigabe/);
  assert.match(view('2033-01-01').faq[1].answer, /Förderprogramme sind beendet/);
});

test('Bildnachweise trennen bereitgestellte Illustrationen und lizenzierte Fremdfotos', () => {
  const src = '/images/presse/beispiel.jpg';
  const illustration = { kind: 'illustration', source: src, alt: 'Motiv', origin: 'Redaktion', usage: 'Meldung', processing: 'JPEG', width: 900, height: 600 };
  const photo = { author: 'Muster', alt: 'Motiv', date: '2030', source: 'https://example.org/bild', license: 'Lizenz', licenseUrl: 'https://example.org/lizenz', width: 900, height: 600 };
  for (const entry of [photo, illustration]) {
    assert.ok(validPressCredit(src, entry));
    for (const key of Object.keys(entry)) assert.equal(validPressCredit(src, { ...entry, [key]: '' }), false, key);
  }
  for (const invalid of [{ ...photo, source: src }, { ...illustration, source: photo.source }, { ...illustration, license: photo.license },
    { ...illustration, author: 'Unbekannt' }, { ...illustration, date: photo.date }, { ...illustration, width: -2 }]) {
    assert.equal(validPressCredit(src, invalid), false);
  }
});
