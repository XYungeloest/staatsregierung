import assert from 'node:assert/strict';
import test from 'node:test';
import { parseTermin } from '@ostrecht/shared/lib/portal/schema.ts';

test('Termintexte folgen dem redaktionellen Tag einschließlich der beiden Grenzen', () => {
  const event = {
    slug: 'sitzung', title: 'Sitzung', date: '2030-04-04', location: 'Beispielort',
    teaser: 'Einladung zur Sitzung.', body: ['Saal A'],
    datedInformation: [
      { from: '2030-04-01', until: '2030-04-02', text: 'Anmeldung möglich' },
      { from: '2030-04-03', text: 'Anmeldefrist abgelaufen' },
    ],
  };
  const at = (day: string) => parseTermin(event, 'Termin', day).body;
  assert.deepEqual(at('2030-04-03'), ['Anmeldefrist abgelaufen', 'Saal A']);
  assert.deepEqual(at('2030-04-01'), ['Anmeldung möglich', 'Saal A']);
  assert.deepEqual(at('2030-03-31'), ['Saal A']);
  assert.deepEqual(at('2030-04-02'), ['Anmeldung möglich', 'Saal A']);
  const reversed = { from: '2030-04-02', until: '2030-04-01', text: 'Ungültig' };
  assert.throws(() => parseTermin({ ...event, datedInformation: [reversed] }, 'Termin'), /Ende vor Beginn/);
});

test('Termine erhalten die Reihenfolge ihrer Rechtsgrundlagen und akzeptieren nur Slugs', () => {
  const event = {
    slug: 'versammlung', title: 'Versammlung', date: '2030-04-04', location: 'Beispielort',
    teaser: 'Einladung zur Versammlung.', body: ['Die Versammlung beginnt um 10 Uhr.'],
  };
  const relatedNormSlugs = ['versammlungsverordnung', 'einladungserlass'];
  assert.equal(parseTermin(event, 'Termin').relatedNormSlugs, undefined);
  assert.deepEqual(parseTermin({ ...event, relatedNormSlugs }, 'Termin').relatedNormSlugs, relatedNormSlugs);
  assert.throws(() => parseTermin({ ...event, relatedNormSlugs: ['../beispiel'] }, 'Termin'), /relatedNormSlugs/);
});
