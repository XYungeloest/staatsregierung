import assert from 'node:assert/strict';
import test from 'node:test';
import { fundstellen, pruefeFundstellen, pruefeRechtsstand, pruefeTitelexport, titelabsaetze, titelansicht } from '../scripts/lib/haushalt/fundstellen.mjs';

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

test('Ein richtiges Zitat mit falschem Stand oder Link fällt im Titelexport auf', () => {
  const ansicht = titelansicht({ zweckbestimmung: 'Test', rechtsgrundlage: 'A', jahre: { 2099: {} } }, 2099, {
    bezeichnungen: {}, rechtsgrundlage: { A: { anzeige: '§ 2', art: 'geltend', weitere: [{ anzeige: '§ 7', art: 'verkuendet' }] } },
  });
  assert.equal(ansicht['Rechtsgrundlage (Art)'], 'Geltendes Recht; Verkündet, noch nicht in Kraft');
  assert.equal(ansicht['Rechtsgrundlage (Adresse)'], '; ');
  const soll = new Map([[key + '/2099', ansicht]]);
  const csv = ['Kapitel;Titel;Jahr;' + Object.keys(ansicht).join(';'),
    '9901;11111;2099;' + Object.values(ansicht).map((s) => '"' + (s ?? '') + '"').join(';')].join('\r\n');
  pruefeTitelexport(csv, soll);
  assert.throws(() => pruefeTitelexport(csv.replace('Geltendes Recht', 'Entwurf'), soll), /Art/);
  assert.throws(() => pruefeTitelexport(csv.replace('"; "', '"falsche-fassung; "'), soll), /Adresse/);
});

test('Die Prüfung vergleicht Status und Absatz mit dem Text der zitierten Stufe', () => {
  const bezug = { normSlug: 'test', fassung: 'neu', anker: 'paragraph-7-abs-2' };
  const norm = {
    meta: { status: 'in-force' },
    versions: [{ versionId: 'neu', validFrom: '2099-01-01', validTo: null,
      body: [{ type: 'paragraph', label: '§ 7', children: [{ type: 'subparagraph', label: '(2)' }] }] }],
  };
  const stand = { art: 'verkuendet', fassung: 'neu' };
  pruefeRechtsstand(bezug, stand, norm, '2098-12-31');
  assert.throws(() => pruefeRechtsstand(bezug, stand, norm, '2099-01-01'), /Rechtsstand/);
  assert.throws(() => pruefeRechtsstand(bezug, { art: 'verkuendet' }, norm, '2098-12-31'), /Rechtsstand/);
  assert.throws(() => pruefeRechtsstand({ ...bezug, anker: 'paragraph-7-abs-3' }, stand, norm, '2098-12-31'), /Sprungziel/);
});
