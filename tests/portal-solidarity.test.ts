import assert from 'node:assert/strict';
import test from 'node:test';
import { parseHomeContent, parsePressemitteilung } from '@ostrecht/shared/lib/portal/schema.ts';
import { activeSolidarity, flagPeriod } from '../apps/portal/src/lib/solidarity.ts';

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
