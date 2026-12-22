import assert from 'node:assert/strict';
import test from 'node:test';
import { fundstellen, pruefeFundstellen, pruefeTitelexport, titelabsaetze } from '../scripts/lib/haushalt/fundstellen.mjs';

const key = '9901/11111';
const original = { Haushaltsvermerk: '§ 8 Absatz 7', Rechtsgrundlage: '§ 8 Abs. 7 HG und § 9 Abs. 4 HG' };

test('Fundstellen bleiben beim Kapitel und beim einzelnen Textfeld', () => {
  const block = titelabsaetze([
    { tag: 'h3', text: 'Kapitel 99 01' }, { tag: 'p', text: '111 11 Haushaltsvermerk. § 8 Absatz 7' },
    { tag: 'h3', text: 'Kapitel 99 02' }, { tag: 'p', text: '111 11 Haushaltsvermerk. § 8 Absatz 5' },
  ]);
  assert.equal(block.get(key).Haushaltsvermerk, original.Haushaltsvermerk);
  assert.notEqual(fundstellen('§ 8 Abs. 7 TstG'), fundstellen('§ 8 Abs. 7 TstVO'));
  assert.equal(fundstellen('TstG § 8 Absatz 7'), fundstellen('§ 8 Abs. 7 TstG'));
  assert.notEqual(fundstellen('§ 4 Abs. 2 bis 4'), fundstellen('§ 4 Abs. 2 und 4'));
  pruefeFundstellen(key, original, { ...original, Haushaltsvermerk: 'Siehe §8 Abs. 7.' });
  assert.throws(() => pruefeFundstellen(key, original, { ...original, ...block.get('9902/11111') }), /Haushaltsvermerk/);
  assert.throws(() => pruefeFundstellen(key, original, { ...original, Rechtsgrundlage: '§ 8 Abs. 7 HG' }), /Rechtsgrundlage/);
});

test('Eine belegte Aktualisierung gilt ausschließlich für die geprüften Wortlaute', () => {
  const alt = { Erläuterung: '§ 4' };
  const neu = { Erläuterung: '§ 6' };
  const d = { [key + ' Erläuterung']: { quelle: '§ 4', anzeige: '§ 6', grund: 'Neufassung', beleg: 'Art. 1' } };
  pruefeFundstellen(key, alt, neu, d);
  assert.throws(() => pruefeFundstellen(key, alt, { Erläuterung: '§ 7' }, d), /Erläuterung/);
});

test('Bei identischem Betrag fällt auch ein einzelner falscher Vermerk im CSV-Export auf', () => {
  const soll = new Map([[key + '/2099', { Betrag: 42, Haushaltsvermerk: '§ 8 Abs. 7' }]]);
  const csv = 'Kapitel;Titel;Jahr;Betrag;Haushaltsvermerk\r\n9901;11111;2099;42;§ 8 Abs. 7';
  pruefeTitelexport(csv, soll);
  assert.throws(() => pruefeTitelexport(csv.replace('Abs. 7', 'Abs. 5'), soll), /Haushaltsvermerk/);
});
