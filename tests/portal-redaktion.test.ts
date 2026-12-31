import assert from 'node:assert/strict';
import test from 'node:test';
import { featuredUntil, selectPress } from '../packages/shared/src/lib/portal/press.ts';
import { formatEventDate, PORTAL_REFERENCE_DATE } from '../packages/shared/src/lib/portal/dates.ts';
import { previewDate } from '../scripts/redaktion-check.ts';
import { uniqueAgencyLinks } from '../apps/portal/src/lib/government-directory.ts';
import { getLawUrl } from '@ostrecht/shared/lib/portal/routes.ts';

test('Terminangaben verwenden Wochentag und Kurzform am Sonnabend unabhängig von der Zeitzone', () => {
  assert.equal(formatEventDate('2030-01-05'), 'Sonnabend, 5. Januar 2030');
  assert.equal(formatEventDate('2030-01-05', 'short'), 'Sa., 5. Januar 2030');
  assert.equal(formatEventDate('2030-01-06'), 'Sonntag, 6. Januar 2030');
});

const report = {
  slug: 'werkstatt', date: '2031-12-16', reportingLocation: 'Musterort', isFeatured: true,
  image: '/images/presse/ort.jpg', imageAlt: 'Tür', imageCaption: 'Archivaufnahme',
};

test('Pressefenster umfasst genau 14 Tage einschließlich Erscheinungstag', () => {
  assert.equal(featuredUntil(report.date), '2031-12-29');
  assert.equal(featuredUntil('2031-12-30'), '2032-01-12');
  assert.equal(featuredUntil('2032-02-20'), '2032-03-04');
  for (const [asOf, active, published] of [
    ['2031-12-15', false, false], ['2031-12-16', true, true], ['2031-12-29', true, true], ['2031-12-30', false, true],
  ] as const) {
    const selection = selectPress([report], asOf);
    assert.deepEqual(selection.published, published ? [report] : []);
    assert.deepEqual(selection.featured, active ? [report] : []);
    assert.equal(selection.story, active ? report : undefined);
  }
});

test('Vorrang, Nachrücken und Archiv sind unabhängig von der Eingangsreihenfolge', () => {
  const ordinary = { ...report, slug: 'regelung', date: '2031-12-22', reportingLocation: undefined };
  const also = { ...report, slug: 'atelier' };
  const fresh = { ...report, slug: 'probe', date: '2031-12-20', isFeatured: false };
  const future = { ...report, slug: 'zukunft', date: '2032-01-14' };
  const entries = [report, ordinary, fresh, future, also];
  for (const items of [entries, entries.toReversed()]) {
    const result = selectPress(items, '2031-12-29');
    assert.equal(result.story, also);
    assert.deepEqual(result.published, [ordinary, fresh, also, report]);
    assert.deepEqual(result.recent, [ordinary, fresh, report]);
    assert.deepEqual(result.featured, [ordinary, also, report]);
    assert.equal(selectPress(items, '2032-01-02').story, fresh);
    assert.equal(selectPress(items, '2032-01-03').story, undefined);
    assert.equal(selectPress(items, '2032-01-06').featured.length, 0);
  }
});

test('Weder ein Bild allein noch ein unvollständiges Bild macht einen Ortsbericht', () => {
  for (const missing of [{ image: '' }, { imageAlt: ' ' }, { reportingLocation: '' }, { imageCaption: '' }, { image: '/logo.svg' }]) {
    assert.equal(selectPress([{ ...report, ...missing }], report.date).story, undefined);
  }
  assert.deepEqual(selectPress([], report.date).recent, []);
});

test('Vorschau validiert die Kalendergrenzen und bleibt unabhängig vom Projektstichtag', () => {
  assert.equal(previewDate([]), PORTAL_REFERENCE_DATE);
  assert.equal(previewDate(['--as-of', '2032-02-29']), '2032-02-29');
  for (const date of ['2031-02-29', '2032-02-30', '2032-04-31', '2032-13-01', '2031-1-2', 'heute']) {
    assert.throws(() => previewDate(['--as-of', date]), /Kalenderdatum/);
  }
  assert.throws(() => previewDate(['--as-of']), /Aufruf/);
  assert.equal(previewDate([]), PORTAL_REFERENCE_DATE);
});

test('Behördenlinks werden nach der Auflösung zusammengeführt und bewahren verschiedene Abschnitte', () => {
  const links = uniqueAgencyLinks([
    { label: 'Auskunft', href: '/recht/norm/beispiel/' },
    { label: 'Automatisch', href: getLawUrl('/norm/beispiel/') },
    { label: 'Antrag', href: '/themen/beispiel/#antrag' },
    { label: 'Kosten', href: '/themen/beispiel/#kosten' },
    { label: 'Formular', href: '/themen/beispiel/#antrag' },
  ]);
  assert.deepEqual(links.map((link) => link.label), ['Auskunft', 'Antrag', 'Kosten']);
});
