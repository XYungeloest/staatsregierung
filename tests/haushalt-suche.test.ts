import assert from 'node:assert/strict';
import test from 'node:test';

import { erstelleSuche, technischeAnfrage } from '../apps/portal/src/scripts/haushalt-suche.ts';

// Erkennung technischer Anfragen der Haushaltssuche; ohne Bestand und ohne DOM.

test('Haushaltssuche: Einzelplan-, Kapitel- und Titelnummern in amtlicher und kurzer Schreibweise', () => {
  assert.deepEqual(technischeAnfrage('Einzelplan 4'), { art: 'einzelplan', wert: '04' });
  assert.deepEqual(technischeAnfrage('04'), { art: 'einzelplan', wert: '04' });
  assert.deepEqual(technischeAnfrage('0407'), { art: 'kapitel', wert: '0407' });
  assert.deepEqual(technischeAnfrage('04 07'), { art: 'kapitel', wert: '0407' });
  assert.deepEqual(technischeAnfrage('633 61'), { art: 'titel', wert: '63361' });
  assert.deepEqual(technischeAnfrage('0407/63361'), { art: 'kapiteltitel', wert: '63361', kapitel: '0407' });
  assert.equal(technischeAnfrage('4'), null);
  assert.equal(technischeAnfrage('Schulessen'), null);
});

test('Amtlicher Titel und Kürzel führen vor einer Erwähnung im Titel und der Einbringungsfassung zur Verkündung', () => {
  const { suche } = erstelleSuche({
    schema: 'haushalt-suchindex/1', periode: '2090-2091', bezeichnung: 'Muster', jahre: ['2090', '2091'],
    einzelplaene: [], kapitel: [], gruppen: {}, funktionen: {}, projekte: [], synonyme: [],
    titel: [['0909', '55555', '', 'Musterfinanzgesetz (MFG) für Archive', '555', '111', -1, 'A', 99, 99]],
    seiten: [
      { t: 'Musterfinanzgesetz 2090/2091', u: '/alt/', d: 'Einbringung', w: 'MFG Drucksache' },
      { t: 'Musterfinanzgesetz 2090/2091', u: '/neu/#muster', d: 'Verkündung', w: '', begriffe: ['MFG', 'MFG 2090/2091', 'Musterfinanzgesetz'] },
    ],
  });
  for (const q of ['Musterfinanzgesetz', 'mfg', 'MFG 2090–2091']) {
    assert.equal(suche(q).treffer[0].schluessel, '/neu/#muster');
  }
  assert.equal(suche('MFG Drucksache').treffer[0].schluessel, '/alt/');
  assert.equal(suche('09 09 / 555 55').treffer[0].schluessel, '0909/55555');
  assert.equal(suche('MFG 2088/2089').treffer.length, 0);
});
