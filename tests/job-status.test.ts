import assert from 'node:assert/strict';
import test from 'node:test';
import { jobStatus, splitJobOffersByDeadline } from '../packages/shared/src/lib/portal/dates.ts';
import type { Stellenangebot } from '../packages/shared/src/lib/portal/schema.ts';

const offer: Stellenangebot = {
  slug: 'muster', title: 'Musterstelle', ressort: 'Musterbehörde', standort: 'Musterort',
  arbeitsbereich: 'Auskunft', employmentType: 'Teilzeit', teaser: 'Beratung', body: ['Beratung'],
  datePosted: '2031-02-01', applicationDeadline: '2031-02-28',
};

test('Veröffentlichung und Fristende zählen beide als Bewerbungstag', () => {
  for (const [date, status] of [
    ['2031-01-31', 'future'], ['2031-02-01', 'open'], ['2031-02-28', 'open'], ['2031-03-01', 'expired'],
  ] as const) {
    assert.equal(jobStatus(offer, date), status);
    assert.deepEqual(splitJobOffersByDeadline([offer], date), {
      current: status === 'open' ? [offer] : [],
      expired: status === 'expired' ? [offer] : [],
    });
  }
});

test('Künftige Anzeigen fehlen auch im Archiv, nach der letzten Frist bleiben nur Archivangebote', () => {
  const next = { ...offer, slug: 'neu', datePosted: '2031-03-05', applicationDeadline: '2031-03-05' };
  const offers = [offer, next];
  assert.deepEqual(splitJobOffersByDeadline(offers, '2031-03-03'), { current: [], expired: [offer] });
  assert.deepEqual(splitJobOffersByDeadline(offers, '2031-03-05'), { current: [next], expired: [offer] });
  assert.deepEqual(splitJobOffersByDeadline(offers, '2031-03-06'), { current: [], expired: [next, offer] });
});
