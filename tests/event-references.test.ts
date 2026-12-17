import assert from 'node:assert/strict';
import test from 'node:test';
import { parseTermin } from '@ostrecht/shared/lib/portal/schema.ts';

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
